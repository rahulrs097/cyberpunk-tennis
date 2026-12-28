// The flat court's pen: the 2D canvas calls that court is drawn with, done by
// the graphics chip in a few big batches (WebGL 2).
//
// The court is some 500 small shapes a frame. Given to a 2D canvas, Chrome on
// a phone prepares and draws each by itself, which took most of a frame (35
// fps on a Nothing Phone (4a), where the 3D courts ran at 60: Rahul,
// 2026-12-29). Here every shape is cut into triangles as it's drawn, they all
// go into one list, and the list is sent once at the end of the frame.
//
// It stands in for a CanvasRenderingContext2D, so the drawing code doesn't
// know which it has, and a phone without WebGL 2 gets the canvas. Only what
// the court uses is here: no clip(), no dashes, and corners are always round.
(function () {
  const CT = (window.CT = window.CT || {});
  const TAU = Math.PI * 2;

  // A corner of a triangle: x, y in pixels, its colour, and two numbers more:
  // for a picture, where in it; for a line, how far this is from its middle
  // and how far out it reaches, so its edges come out smooth however thin.
  const SIZE = 5;
  const VERT = `#version 300 es
in vec2 p; in vec4 c; in vec2 q; uniform vec2 size; out vec4 col; out vec2 at;
void main() { col = c; at = q; gl_Position = vec4(p.x * size.x - 1.0, 1.0 - p.y * size.y, 0.0, 1.0); }`;
  const PLAIN = `#version 300 es
precision mediump float; in vec4 col; in vec2 at; out vec4 o;
void main() { float a = col.a * clamp(at.y - abs(at.x), 0.0, 1.0); o = vec4(col.rgb * a, a); }`;
  const PICTURE = `#version 300 es
precision mediump float; in vec4 col; in highp vec2 at; uniform sampler2D pic; out vec4 o;
void main() { o = texture(pic, at) * col.a; }`;

  // What a stretch of the list is. A shape that can't be drawn straight off
  // (it bends inwards, or is see-through and may cross itself) is marked out
  // in the stencil first, then coloured in where it's marked.
  const DRAW = 0, PIC = 1, WIND = 2, MARK = 3, COLOUR = 4;

  // colours as four bytes, by the words they were given in
  const known = new Map();
  function colour(s) {
    let v = known.get(s);
    if (v !== undefined) return v;
    let r = 0, g = 0, b = 0, a = 1;
    if (s[0] === '#') {
      const n = parseInt(s.slice(1), 16);
      if (s.length === 4) { r = (n >> 8) * 17; g = ((n >> 4) & 15) * 17; b = (n & 15) * 17; } else { r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
    } else [r, g, b, a = 1] = s.slice(s.indexOf('(') + 1, -1).split(',').map(Number);
    v = (r | (g << 8) | (b << 16) | (Math.round(a * 255) << 24)) >>> 0;
    if (known.size > 3000) known.clear();   // (fading colours are never the same twice)
    known.set(s, v);
    return v;
  }
  const faded = (c, k) => (k >= 1 ? c : ((c & 0xffffff) | (Math.round((c >>> 24) * k) << 24)) >>> 0);

  // A gradient: its stops, and whether it runs along a line or out from a point
  class Gradient {
    constructor(round, x0, y0, x1, y1) { Object.assign(this, { round, x0, y0, x1, y1, stops: [] }); }
    addColorStop(t, col) { this.stops.push([t, colour(col)]); }
  }

  // All a pen remembers with save()
  const KEPT = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'globalAlpha', 'font', 'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur', 'a', 'b', 'c', 'd', 'e', 'f'];

  // half a turn in n steps, as cosines and sines, for the round ends of lines
  const HALF = Array.from({ length: 13 }, (_, n) => Array.from({ length: 2 * n + 2 }, (_, k) => Math[k % 2 ? 'sin' : 'cos'](((k >> 1) / Math.max(1, n)) * Math.PI)));

  class Pen {
    constructor(canvas, gl) {
      this.canvas = canvas; this.gl = gl; this.lost = false;
      this.stack = [];
      this.reset();
      this.F = this.I = this.T = null; this.mostN = this.mostM = 0;
      this.room(1 << 14, 1 << 16);
      this.X = new Float64Array(1 << 14); this.Y = new Float64Array(1 << 14);   // the path's points, in pixels
      this.from = []; this.shut = [];   // where each part of it starts, and whether it's closed
      this.np = 0; this.open = false;
      this.px = []; this.py = []; this.ex = []; this.ey = []; this.hard = [];   // (one shape at a time, worked out here)
      this.n = 0; this.m = 0;   // how many corners, and how many of them the triangles name
      this.list = [];   // [kind, first of those, how many, picture], over and over
      this.setup();
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
      canvas.addEventListener('webglcontextrestored', () => { this.setup(); this.lost = false; });
    }
    room(n, m) {
      const F = new Float32Array(n * SIZE), T = new Uint32Array(m);
      if (this.F) { F.set(this.F); T.set(this.T); }
      this.F = F; this.I = new Uint32Array(F.buffer); this.T = T;   // (I: the same corners, to put colours in)
      this.mostN = n; this.mostM = m;
    }
    // makes sure n more corners and m more triangles fit
    need(n, m) { if (this.n + n > this.mostN || this.m + m * 3 > this.mostM) this.room(this.mostN * 2 + n, this.mostM * 2 + m * 3); }
    setup() {
      const { gl } = this;
      const program = (frag) => {
        const p = gl.createProgram();
        for (const [kind, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) { const s = gl.createShader(kind); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); }
        ['p', 'c', 'q'].forEach((name, i) => gl.bindAttribLocation(p, i, name));
        gl.linkProgram(p);
        return { p, size: gl.getUniformLocation(p, 'size') };
      };
      this.plain = program(PLAIN); this.picture = program(PICTURE);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, SIZE * 4, 0);
      gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, SIZE * 4, 8);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, SIZE * 4, 12);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.STENCIL_TEST);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      this.most = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      this.pics = new WeakMap(); this.words = new Map();
    }
    reset() {
      // (each by name: set in a loop, they'd make every use of the pen slower)
      this.fillStyle = this.strokeStyle = this.shadowColor = '#000000'; this.lineWidth = 1; this.lineCap = 'butt'; this.lineJoin = 'round'; this.globalAlpha = 1; this.shadowBlur = 0;
      this.font = '10px sans-serif'; this.textAlign = 'start'; this.textBaseline = 'alphabetic';
      this.a = this.d = 1; this.b = this.c = this.e = this.f = 0;
      this.stack.length = 0;
    }

    // ---------------- a frame ----------------
    begin() {
      this.reset(); this.n = this.m = 0; this.list.length = 0; this.beginPath();
      if (this.words.size > 24) {
        for (const { cv } of this.words.values()) { const p = this.pics.get(cv); if (p) this.gl.deleteTexture(p.tex); this.pics.delete(cv); }
        this.words.clear();
      }
    }
    end() {
      const { gl, canvas, list } = this;
      if (this.lost) return;
      const W = canvas.width, H = canvas.height;
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 1); gl.clearStencil(0); gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      for (const p of [this.picture, this.plain]) { gl.useProgram(p.p); gl.uniform2f(p.size, 2 / W, 2 / H); }
      gl.bufferData(gl.ARRAY_BUFFER, this.F, gl.STREAM_DRAW, 0, this.n * SIZE);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.T, gl.STREAM_DRAW, 0, this.m);
      let was = -1, tex = null;
      for (let i = 0; i < list.length; i += 4) {
        const kind = list[i];
        if (kind !== was) {
          if (kind === PIC) gl.useProgram(this.picture.p); else if (was === PIC) gl.useProgram(this.plain.p);
          if (kind === WIND) {
            gl.stencilFunc(gl.ALWAYS, 0, 255);
            gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP); gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP);
          } else if (kind === MARK) { gl.stencilFunc(gl.ALWAYS, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE); } else if (kind === COLOUR) { gl.stencilFunc(gl.NOTEQUAL, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.ZERO); } else if (was === -1 || was > PIC) { gl.stencilFunc(gl.ALWAYS, 0, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP); }
          was = kind;
        }
        if (kind === PIC && list[i + 3] !== tex) { tex = list[i + 3]; gl.bindTexture(gl.TEXTURE_2D, tex); }
        gl.drawElements(gl.TRIANGLES, list[i + 2], gl.UNSIGNED_INT, list[i + 1] * 4);
      }
    }
    // the triangles added since `from` are a stretch of this kind
    did(kind, from, tex = null) {
      const { list } = this, k = list.length - 4, n = this.m - from;
      if (n <= 0) return;
      if (kind <= PIC && k >= 0 && list[k] === kind && list[k + 3] === tex) list[k + 2] += n;
      else list.push(kind, from, n, tex);
    }
    // a corner, and a triangle of three (after need())
    v(x, y, col, q, w) {
      const n = this.n++, i = n * SIZE, { F } = this;
      F[i] = x; F[i + 1] = y; this.I[i + 2] = col; F[i + 3] = q; F[i + 4] = w;
      return n;
    }
    tri(a, b, c) { const { T } = this, m = this.m; T[m] = a; T[m + 1] = b; T[m + 2] = c; this.m = m + 3; }

    // ---------------- where things go ----------------
    save() { const s = {}; for (const k of KEPT) s[k] = this[k]; this.stack.push(s); }
    restore() { const s = this.stack.pop(); if (s) Object.assign(this, s); }
    getTransform() { const { a, b, c, d, e, f } = this; return { a, b, c, d, e, f }; }
    setTransform(a, b, c, d, e, f) { if (typeof a === 'object') ({ a, b, c, d, e, f } = a); this.a = a; this.b = b; this.c = c; this.d = d; this.e = e; this.f = f; }
    transform(a, b, c, d, e, f) { const m = this.getTransform(); this.setTransform(m.a * a + m.c * b, m.b * a + m.d * b, m.a * c + m.c * d, m.b * c + m.d * d, m.a * e + m.c * f + m.e, m.b * e + m.d * f + m.f); }
    translate(x, y) { this.transform(1, 0, 0, 1, x, y); }
    scale(x, y) { this.transform(x, 0, 0, y, 0, 0); }
    rotate(t) { const c = Math.cos(t), s = Math.sin(t); this.transform(c, s, -s, c, 0, 0); }
    big() { return Math.sqrt(Math.abs(this.a * this.d - this.b * this.c)); }

    // ---------------- the path ----------------
    beginPath() { this.np = 0; this.from.length = 0; this.shut.length = 0; this.open = false; }
    // (x, y: already in pixels)
    point(x, y) {
      if (this.np >= this.X.length) for (const k of ['X', 'Y']) { const A = new Float64Array(this.np * 2); A.set(this[k]); this[k] = A; }
      this.X[this.np] = x; this.Y[this.np++] = y;
    }
    moveTo(x, y) {
      const { from, np } = this;
      if (from.length && from[from.length - 1] === np - 1) this.np--; else { from.push(np); this.shut.push(false); }   // (a lone point goes)
      this.open = true;
      this.point(this.a * x + this.c * y + this.e, this.b * x + this.d * y + this.f);
    }
    lineTo(x, y) {
      if (!this.open) { if (!this.from.length) { this.moveTo(x, y); return; } this.again(); }
      this.point(this.a * x + this.c * y + this.e, this.b * x + this.d * y + this.f);
    }
    // on from where the part just closed began
    again() { const s = this.from[this.from.length - 1]; this.from.push(this.np); this.shut.push(false); this.open = true; this.point(this.X[s], this.Y[s]); }
    closePath() { if (this.open) { this.shut[this.shut.length - 1] = true; this.open = false; } }
    quadraticCurveTo(cx, cy, x, y) {
      if (!this.open) this.lineTo(cx, cy);
      const x0 = this.X[this.np - 1], y0 = this.Y[this.np - 1], { a, b, c, d, e, f } = this;
      const x1 = a * cx + c * cy + e, y1 = b * cx + d * cy + f, x2 = a * x + c * y + e, y2 = b * x + d * y + f;
      // (as many pieces as keep it within a fifth of a pixel of the curve)
      const bend = Math.abs(x0 - 2 * x1 + x2) + Math.abs(y0 - 2 * y1 + y2), n = Math.min(24, Math.ceil(Math.sqrt(bend * 1.25)));
      for (let i = 1; i < n; i++) { const t = i / n, u = 1 - t; this.point(u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2); }
      this.point(x2, y2);
    }
    arc(x, y, r, t0, t1, back) { this.ellipse(x, y, r, r, 0, t0, t1, back); }
    ellipse(x, y, rx, ry, turn, t0, t1, back) {
      let d = t1 - t0;
      if (back) d = -d;   // (the way round it's asked for, however the angles are given)
      if (d < 0) d -= TAU * (Math.ceil(d / TAU) - 1);
      d = Math.min(d, TAU) * (back ? -1 : 1);
      const r = Math.max(0.5, Math.max(Math.abs(rx), Math.abs(ry)) * this.big()), n = Math.max(2, Math.min(64, Math.ceil(Math.abs(d) / (2 * Math.acos(Math.max(0, 1 - 0.15 / r))))));
      const co = Math.cos(turn), si = Math.sin(turn);
      for (let i = 0; i <= n; i++) { const t = t0 + (d * i) / n, u = Math.cos(t) * rx, w = Math.sin(t) * ry; this.lineTo(x + u * co - w * si, y + u * si + w * co); }
    }

    // ---------------- filling ----------------
    fill() {
      const { from, X, Y } = this, W = this.canvas.width, H = this.canvas.height, g = typeof this.fillStyle === 'string' ? null : this.fillStyle;
      const col = g ? 0 : faded(colour(this.fillStyle), this.globalAlpha), parts = from.length;
      if (!g && col < 0x1000000) return;
      const solid = !g && col >= 0xff000000, start = this.m;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      const { hard } = this;
      hard.length = 0;
      for (let k = 0; k < parts; k++) {
        const s = from[k], e = k + 1 < parts ? from[k + 1] : this.np;
        if (e - s < 3) continue;
        let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
        for (let i = s; i < e; i++) { const x = X[i], y = Y[i]; if (x < u0) u0 = x; if (x > u1) u1 = x; if (y < v0) v0 = y; if (y > v1) v1 = y; }
        if (u1 < 0 || v1 < 0 || u0 > W || v0 > H) continue;   // (off the screen)
        // solid, or all one part, and bulging everywhere: as it is
        if (!g && (solid || parts === 1) && this.bulges(s, e)) { this.smooth(s, e, col); continue; }
        hard.push(s, e);
        x0 = Math.min(x0, u0); x1 = Math.max(x1, u1); y0 = Math.min(y0, v0); y1 = Math.max(y1, v1);
      }
      this.did(DRAW, start);
      if (!hard.length) return;
      const mark = this.m;
      for (let i = 0; i < hard.length; i += 2) this.fan(hard[i], hard[i + 1]);
      this.did(WIND, mark);
      this.cover(x0, y0, x1, y1, g, col);
    }
    // does the part from s to e turn the same way at every corner, once round?
    bulges(s, e) {
      const { X, Y } = this;
      let ux = 0, uy = 0, way = 0, flips = 0, side = 0, fx = 0, fy = 0;
      for (let i = s; i <= e; i++) {
        let vx, vy;
        if (i < e) { const k = i + 1 < e ? i + 1 : s; vx = X[k] - X[i]; vy = Y[k] - Y[i]; if (vx * vx + vy * vy < 1e-6) continue; } else { vx = fx; vy = fy; }
        if (ux || uy) { const t = ux * vy - uy * vx; if (t > 1e-3 || t < -1e-3) { if (way && t > 0 !== way > 0) return false; way = t; } } else { fx = vx; fy = vy; }
        if (i < e && (vx > 1e-4 || vx < -1e-4)) { const q = vx > 0 ? 1 : -1; if (side && q !== side && ++flips > 2) return false; side = q; }
        ux = vx; uy = vy;
      }
      return true;
    }
    fan(s, e) {
      const { X, Y } = this, o = this.n;
      this.need(e - s, e - s);
      for (let i = s; i < e; i++) this.v(X[i], Y[i], 0, 0, 1);
      for (let i = 2; i < e - s; i++) this.tri(o, o + i - 1, o + i);
    }
    // The same with soft edges: half a pixel in from its outline it's solid,
    // half a pixel out it's gone. What is too thin for that gets fainter
    // instead, so far lines stay whole lines and don't break up into dashes.
    smooth(s, e, col) {
      const { X, Y } = this, px = this.px, py = this.py;
      let n = 0;
      for (let i = s; i < e; i++) if (!n || Math.abs(X[i] - px[n - 1]) + Math.abs(Y[i] - py[n - 1]) > 0.01) { px[n] = X[i]; py[n++] = Y[i]; }
      if (n > 1 && Math.abs(px[0] - px[n - 1]) + Math.abs(py[0] - py[n - 1]) <= 0.01) n--;
      if (n > 2) this.soft(n, col);
    }
    // (the n corners now in px, py)
    soft(n, col, half) {
      const { px, py, ex, ey } = this;
      let area = 0, round = 0;
      for (let i = 0; i < n; i++) {
        const k = i + 1 < n ? i + 1 : 0, dx = px[k] - px[i], dy = py[k] - py[i], l = Math.sqrt(dx * dx + dy * dy);
        area += px[i] * py[k] - px[k] * py[i]; round += l; ex[i] = dx / l; ey[i] = dy / l;
      }
      const way = area > 0 ? 1 : -1;
      area = Math.abs(area) / 2;
      if (area < 1e-3) return;
      // how wide it is: all over, or, for a strip, at either end of it
      let w0 = (area / round) * 2, w1 = w0, first = 0;
      if (n === 4) {
        const len = (i) => { const k = (i + 1) & 3, dx = px[k] - px[i], dy = py[k] - py[i]; return dx * dx + dy * dy; };
        first = len(0) + len(2) > len(1) + len(3) ? 1 : 0;   // (its two short sides start here and two on)
        const a = first, b = (first + 1) & 3, c = (first + 2) & 3, d = (first + 3) & 3;
        w0 = Math.abs((px[b] - px[a]) * ey[b] - (py[b] - py[a]) * ex[b]); w1 = Math.abs((px[d] - px[c]) * ey[b] - (py[d] - py[c]) * ex[b]);
        // one that's a pixel wide somewhere along it only starts to fade there
        if (!half && ((w0 > 1.1 && w1 < 0.9) || (w1 > 1.1 && w0 < 0.9))) {
          const t = (1 - w0) / (w1 - w0), xc = px[c], yc = py[c], xd = px[d], yd = py[d];
          const xm = px[b] + (xc - px[b]) * t, ym = py[b] + (yc - py[b]) * t, xn = px[a] + (xd - px[a]) * t, yn = py[a] + (yd - py[a]) * t;
          px[c] = xm; py[c] = ym; px[d] = xn; py[d] = yn;
          this.soft(4, col, true);
          px[a] = xn; py[a] = yn; px[b] = xm; py[b] = ym; px[c] = xc; py[c] = yc; px[d] = xd; py[d] = yd;
          this.soft(4, col, true);
          return;
        }
      }
      this.need(2 * n, 3 * n);
      const o = this.n;   // (each corner twice: the solid one, then the one that's gone)
      for (let i = 0; i < n; i++) {
        const j = i ? i - 1 : n - 1, w = n === 4 && ((i - first) & 3) > 1 ? w1 : w0, m = way / Math.max(0.3, 1 + ex[i] * ex[j] + ey[i] * ey[j]);
        const mx = (ey[i] + ey[j]) * m, my = -(ex[i] + ex[j]) * m, d = Math.min(0.5, w / 2), c = w >= 1 ? col : faded(col, (2 * w) / (w + 1));
        this.v(px[i] - mx * d, py[i] - my * d, c, 0, 1); this.v(px[i] + mx * 0.5, py[i] + my * 0.5, c, 1, 1);
      }
      for (let i = 2; i < n; i++) this.tri(o, o + 2 * i - 2, o + 2 * i);
      for (let i = 0, j = n - 1; i < n; j = i++) { this.tri(o + 2 * j, o + 2 * j + 1, o + 2 * i); this.tri(o + 2 * i, o + 2 * j + 1, o + 2 * i + 1); }
    }
    // colours in what is marked, inside this box
    cover(x0, y0, x1, y1, g, col) {
      const start = this.m;
      x0 -= 1; y0 -= 1; x1 += 1; y1 += 1;
      if (g) this.shaded(g, x0, y0, x1, y1); else this.quad(x0, y0, x1, y0, x1, y1, x0, y1, col);
      this.did(COLOUR, start);
    }
    quad(ax, ay, bx, by, cx, cy, dx, dy, col) {
      this.need(4, 2);
      const o = this.v(ax, ay, col, 0, 1);
      this.v(bx, by, col, 0, 1); this.v(cx, cy, col, 0, 1); this.v(dx, dy, col, 0, 1);
      this.tri(o, o + 1, o + 2); this.tri(o, o + 2, o + 3);
    }
    // ... with a gradient: bands across it, or rings round its middle, that
    // reach past the box (what isn't marked stays as it was)
    shaded(g, x0, y0, x1, y1) {
      const { a, b, c, d, e, f, globalAlpha: k, n: o } = this, S = g.stops.map(([t, col]) => [t, faded(col, k)]), last = S[S.length - 1][1];
      const gx = a * g.x0 + c * g.y0 + e, gy = b * g.x0 + d * g.y0 + f, far = Math.hypot(x1 - x0, y1 - y0) + Math.hypot(gx - x0, gy - y0);
      if (g.round) {
        const R = g.x1 * this.big(), N = 28, rings = [[0, S[0][1]], ...S.map(([t, col]) => [t * R, col]), [R + far * 1.01, last]];
        this.need(rings.length * N, rings.length * N * 2);
        for (const [r, col] of rings) for (let i = 0; i < N; i++) this.v(gx + Math.cos((i / N) * TAU) * r, gy + Math.sin((i / N) * TAU) * r, col, 0, 1);
        for (let q = 1; q < rings.length; q++) {
          if (rings[q][0] <= rings[q - 1][0]) continue;
          for (let i = 0, j = N - 1; i < N; j = i++) { const A = o + (q - 1) * N, B = o + q * N; this.tri(A + j, B + j, B + i); this.tri(A + j, B + i, A + i); }
        }
      } else {
        const hx = a * g.x1 + c * g.y1 + e - gx, hy = b * g.x1 + d * g.y1 + f - gy, L = Math.hypot(hx, hy) || 1, nx = (-hy / L) * far, ny = (hx / L) * far;
        const bands = [[-far / L, S[0][1]], ...S, [1 + far / L, last]];
        this.need(bands.length * 2, bands.length * 2);
        bands.forEach(([t, col], q) => {
          this.v(gx + hx * t - nx, gy + hy * t - ny, col, 0, 1); this.v(gx + hx * t + nx, gy + hy * t + ny, col, 0, 1);
          if (q) { const A = o + q * 2; this.tri(A - 2, A - 1, A + 1); this.tri(A - 2, A + 1, A); }
        });
      }
    }
    fillRect(x, y, w, h) {
      const col = faded(colour(this.fillStyle), this.globalAlpha), { a, b, c, d, e, f } = this, start = this.m;
      const X = (u, v) => a * u + c * v + e, Y = (u, v) => b * u + d * v + f;
      this.quad(X(x, y), Y(x, y), X(x + w, y), Y(x + w, y), X(x + w, y + h), Y(x + w, y + h), X(x, y + h), Y(x, y + h), col);
      this.did(DRAW, start);
    }

    // ---------------- lines ----------------
    stroke() {
      if (this.shadowBlur > 0) {   // (a soft glow round the line)
        const { shadowBlur: s, lineWidth, strokeStyle, globalAlpha } = this;
        this.shadowBlur = 0; this.strokeStyle = this.shadowColor;
        for (const [k, q] of [[1.5, 0.12], [0.9, 0.16], [0.4, 0.25]]) { this.lineWidth = lineWidth + s * k; this.globalAlpha = globalAlpha * q; this.stroke(); }
        Object.assign(this, { shadowBlur: s, lineWidth, strokeStyle, globalAlpha });
      }
      const w = this.lineWidth * this.big();
      // (thinner than a pixel: a pixel wide, and fainter)
      const col = faded(colour(this.strokeStyle), this.globalAlpha * Math.min(1, w)), h = Math.max(1, w) / 2;
      if (col < 0x1000000) return;
      const start = this.m, solid = colour(this.strokeStyle) >= 0xff000000 && this.globalAlpha >= 1;
      // See-through and wide, it's marked out first, so that it isn't darker
      // where it crosses or turns
      const straight = this.from.length === 1 && this.np === 2;
      if (solid || h < 1.1 || straight) { this.lines(h, col, 0.5); this.did(DRAW, start); return; }
      const { X, Y, np } = this, W = this.canvas.width, H = this.canvas.height;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < np; i++) { const x = X[i], y = Y[i]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 + h < 0 || y1 + h < 0 || x0 - h > W || y0 - h > H) return;
      this.lines(h, 0, 0); this.did(MARK, start);
      this.cover(x0 - h * 1.5, y0 - h * 1.5, x1 + h * 1.5, y1 + h * 1.5, null, col);
    }
    // h: half the width; soft: how far past that its edge fades out
    lines(h, col, soft) {
      const { X, Y, from, shut, px, py } = this, round = this.lineCap === 'round', H = h + soft, w = soft ? h + 0.5 : 1e3, thin = h < 1.3;
      for (let k = 0; k < from.length; k++) {
        const s = from[k], e = k + 1 < from.length ? from[k + 1] : this.np;
        let n = e - s, loop = shut[k];
        if (n < 2) continue;
        // its points, without repeats
        let m = 0;
        for (let i = s; i < e; i++) if (!m || Math.abs(X[i] - px[m - 1]) + Math.abs(Y[i] - py[m - 1]) > 0.02) { px[m] = X[i]; py[m++] = Y[i]; }
        if (loop && m > 2 && Math.abs(px[0] - px[m - 1]) + Math.abs(py[0] - py[m - 1]) < 0.02) m--;
        n = m;
        if (n < 2) { if (round) this.disc(px[0], py[0], H, col, w); continue; }
        if (n < 3) loop = false;
        const segs = loop ? n : n - 1;
        // the first piece's way, and the two corners (one either side) it starts from
        this.need(n * 32 + 28, n * 26 + 24);   // (its rounded turns too)
        let ux = px[1] - px[0], uy = py[1] - py[0], l = Math.sqrt(ux * ux + uy * uy), last; ux /= l; uy /= l;
        const ox = ux, oy = uy, out = !loop && round && thin ? h : 0;
        if (loop) {
          let tx = px[0] - px[n - 1], ty = py[0] - py[n - 1]; l = Math.sqrt(tx * tx + ty * ty); tx /= l; ty /= l;
          const co = tx * ux + ty * uy, k = 1 / (1 + co);
          if (co > 0.6) last = this.pair(px[0], py[0], -(uy + ty) * k, (ux + tx) * k, H, col, w); else { last = this.pair(px[0], py[0], -uy, ux, H, col, w); if (!thin) this.disc(px[0], py[0], H, col, w); }
        } else {
          if (round && !thin) this.capEnd(px[0], py[0], -ux, -uy, H, col, w);
          last = this.pair(px[0] - ux * out, py[0] - uy * out, -uy, ux, H, col, w);
        }
        for (let i = 0; i < segs; i++) {
          const q = i + 1 < n ? i + 1 : 0, x = px[q], y = py[q], end = i === segs - 1;
          let nx = ox, ny = oy, now, next;
          if (end && !loop) {
            if (round && !thin) this.capEnd(x, y, ux, uy, H, col, w);
            now = next = this.pair(x + ux * out, y + uy * out, -uy, ux, H, col, w);
          } else {
            if (!end) { const z = q + 1 < n ? q + 1 : 0; nx = px[z] - x; ny = py[z] - y; l = Math.sqrt(nx * nx + ny * ny); nx /= l; ny /= l; }
            const co = ux * nx + uy * ny, k = 1 / (1 + co);
            if (co > 0.6) now = next = this.pair(x, y, -(uy + ny) * k, (ux + nx) * k, H, col, w);
            else {   // a sharp turn: rounded off
              now = this.pair(x, y, -uy, ux, H, col, w);
              if (!thin && !end) this.disc(x, y, H, col, w);
              next = end ? now : this.pair(x, y, -ny, nx, H, col, w);
            }
          }
          this.tri(last, last + 1, now); this.tri(now, last + 1, now + 1);
          last = next; ux = nx; uy = ny;
        }
      }
    }
    // the two corners either side of a point on a line; m: which way, and how far
    pair(x, y, mx, my, H, col, w) {
      const n = this.v(x + mx * H, y + my * H, col, H, w);
      this.v(x - mx * H, y - my * H, col, -H, w);
      return n;
    }
    // half a disc on a line's end, facing ux, uy
    capEnd(x, y, ux, uy, H, col, w) {
      const n = Math.max(3, Math.min(12, Math.ceil(H * 0.9 + 2))), turns = HALF[n];
      this.need(n + 2, n);
      const o = this.v(x, y, col, 0, w);
      for (let i = 0; i <= n; i++) {
        const c = turns[2 * i], s = turns[2 * i + 1];
        this.v(x + (ux * s - uy * c) * H, y + (ux * c + uy * s) * H, col, H, w);
        if (i) this.tri(o, o + i, o + i + 1);
      }
    }
    disc(x, y, H, col, w) { this.capEnd(x, y, 1, 0, H, col, w); this.capEnd(x, y, -1, 0, H, col, w); }

    // ---------------- pictures and words ----------------
    // A canvas is sent to the graphics chip once. One that's painted again has
    // a `key` that changes when it is (or is null while it changes all the time).
    drawImage(src, ...o) {
      const W = src.width || 1, H = src.height || 1;
      let sx = 0, sy = 0, sw = W, sh = H, x, y, w, h;
      if (o.length > 4) [sx, sy, sw, sh, x, y, w, h] = o; else [x, y, w = W, h = H] = o;
      const tex = this.send(src), { a, b, c, d, e, f } = this, start = this.m, col = faded(0xffffffff, this.globalAlpha);
      const u0 = sx / W, v0 = sy / H, u1 = (sx + sw) / W, v1 = (sy + sh) / H;
      const at = (px, py, u, v) => this.v(a * px + c * py + e, b * px + d * py + f, col, u, v);
      this.need(4, 2);
      const n = at(x, y, u0, v0);
      at(x + w, y, u1, v0); at(x + w, y + h, u1, v1); at(x, y + h, u0, v1);
      this.tri(n, n + 1, n + 2); this.tri(n, n + 2, n + 3);
      this.did(PIC, start, tex);
    }
    send(src) {
      const { gl, pics, most } = this;
      let p = pics.get(src);
      if (p && src.key !== null && p.key === src.key) return p.tex;
      if (!p) pics.set(src, p = { tex: gl.createTexture() });
      p.key = src.key;
      let from = src;
      if (src.width > most || src.height > most) {   // (bigger than the chip can hold)
        const k = most / Math.max(src.width, src.height);
        from = document.createElement('canvas'); from.width = Math.floor(src.width * k); from.height = Math.floor(src.height * k);
        from.getContext('2d').drawImage(src, 0, 0, from.width, from.height);
      }
      gl.bindTexture(gl.TEXTURE_2D, p.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from);
      // (the billboard's is drawn a good deal smaller than it is)
      const small = src.width <= 1024;
      if (small) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, small ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return p.tex;
    }
    measureText(t) { const x = SCRATCH(); x.font = this.font; return x.measureText(t); }
    fillText(t, x, y) { this.text(t, x, y, this.fillStyle, 0); }
    strokeText(t, x, y) { this.text(t, x, y, this.strokeStyle, this.lineWidth); }
    // a word is painted on a small canvas of its own, kept while it's in use
    text(t, x, y, col, line) {
      const ready = document.fonts ? document.fonts.status : '', id = [t, col, line, this.font, this.textAlign, this.textBaseline, ready].join('|');
      let s = this.words.get(id);
      if (!s) {
        const px = parseFloat((this.font.match(/([\d.]+)px/) || [0, 16])[1]), k = Math.max(1, Math.min(2, 48 / px)), w = Math.ceil(this.measureText(t).width + px + line * 2), h = Math.ceil(px * 2 + line * 2);
        const cv = document.createElement('canvas'), c = cv.getContext('2d');
        cv.width = Math.ceil(w * k); cv.height = Math.ceil(h * k);
        const ox = this.textAlign === 'center' ? w / 2 : this.textAlign === 'right' || this.textAlign === 'end' ? w - px / 2 - line : px / 2 + line, oy = this.textBaseline === 'middle' ? h / 2 : h * 0.68;
        c.setTransform(k, 0, 0, k, 0, 0);
        Object.assign(c, { font: this.font, textAlign: this.textAlign, textBaseline: this.textBaseline, lineJoin: 'round', fillStyle: col, strokeStyle: col, lineWidth: line });
        if (line) c.strokeText(t, ox, oy); else c.fillText(t, ox, oy);
        this.words.set(id, s = { cv, w, h, ox, oy });
      }
      this.drawImage(s.cv, x - s.ox, y - s.oy, s.w, s.h);
    }

    createLinearGradient(x0, y0, x1, y1) { return new Gradient(false, x0, y0, x1, y1); }
    // (from a point outwards: r0 is always 0 here)
    createRadialGradient(x0, y0, r0, x1, y1, r1) { return new Gradient(true, x0, y0, r1, 0); }
  }
  let scratch = null;
  const SCRATCH = () => scratch || (scratch = document.createElement('canvas').getContext('2d'));

  // A pen on a canvas of its own, or null on a phone that can't: without WebGL
  // 2, or (unless `anyhow`) with no graphics chip to run it, where the 2D
  // canvas is the faster one.
  CT.createPen = (anyhow) => {
    const canvas = document.createElement('canvas');
    let gl = null;
    try { gl = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: false, stencil: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !anyhow }); } catch (e) { /* none */ }
    if (!gl || !gl.getContextAttributes().stencil) return null;
    // (not every browser turns down software when it's asked to)
    const info = !anyhow && gl.getExtension('WEBGL_debug_renderer_info');
    if (info && /swiftshader|llvmpipe|software|basic render/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))) return null;
    return new Pen(canvas, gl);
  };
})();
