// The Cyberpunk (flat) court's scenery: the sky and the city, the rooftop car
// park with everything that stands on it, the court and its net. It's drawn
// the way the players are (people2d.js): flat colour inside ink outlines, lit
// from where the lamps hang. render.js keeps the camera, the billboard's
// picture and the order things are drawn in.
(function () {
  const CT = (window.CT = window.CT || {});
  const { COURT, PAL, LAMPS, CARS, BOARD, NEXT_DROP, LOT_EDGE, LOT_BACK, STALL_IN, STALL_OUT, STALL_W,
    hash, hexA, proj, sizeAt, toCam, addShape: add, addGroundQuad, segment, glowSprite } = CT.R2D;
  const TAU = Math.PI * 2, clamp = CT.clamp;

  const INK = '#0c0720';
  const DECK = '#1d1b33', FOG = '#1a1036';
  // The court's paint: charcoal, so its lines and the lamps' colours glow on
  // it. (Any blacker and the ball's shadow, which shows its height, is lost.)
  // out / in: outside and inside the singles lines; arrow, stripe: the shapes
  // over each; slot: the channel the lines are set in
  const PAINT = { out: '#1f1e2a', in: '#2d2c3b', arrow: '#3b3a4e', stripe: '#282735', edge: '#b0368a', slot: '#0f0e18' };
  const LOT_X = 28;                                   // the roof's half width

  // ---------------- lamp light ----------------
  const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const HEAD_Z = 7.38;
  // (c: its light, paler than the lamp looks, so paint keeps its own colour;
  // on: what it does to the court's blue)
  const HEADS = LAMPS.map(([x, y, col]) => ({ x: x * 0.75, y, col, c: rgb(col).map((v) => (v / 255) * 0.66 + 0.3), on: { '#ffb04a': '#e2689a' }[col] || col }));
  const NIGHT = [0.42, 0.42, 0.62];
  // A flat surface's colour: its paint under the night sky and whichever lamps
  // it faces, in a few clear steps (everything here stands still, so this is
  // worked out once). n: which way it faces, p: where it is.
  function tone(paint, n, p, k = 1) {
    const e = NIGHT.map((v) => v * (0.72 + 0.28 * n[2]));
    for (const l of HEADS) {
      const x = l.x - p[0], y = l.y - p[1], z = HEAD_Z - p[2], d = Math.hypot(x, y, z) || 1;
      const face = (x * n[0] + y * n[1] + z * n[2]) / d;
      if (face <= 0) continue;
      const w = (30 * face) / (d * d + 12);
      for (let i = 0; i < 3; i++) e[i] += l.c[i] * w;
    }
    const top = Math.max(e[0], e[1], e[2]), step = Math.max(0.4, Math.round(top * 5) / 5) / top;
    const c = rgb(paint);
    return `rgb(${c.map((v, i) => Math.min(255, Math.round(v * e[i] * step * k))).join()})`;
  }

  // The colour in `list` that col can't be told from, or col, added to it:
  // faces of one colour are filled in one go, so fewer colours draw faster
  function alike(list, col) {
    const c = parts(col), near = list.find((o) => parts(o).every((v, i) => Math.abs(v - c[i]) <= 5));
    if (!near) list.push(col);
    return near || col;
  }
  const parts = (col) => (col[0] === '#' ? rgb(col) : col.match(/\d+/g).map(Number));

  // ---------------- solid things ----------------
  // A thing standing on the roof: flat faces ({ a: corners as x, y, z, x, y,
  // z..., n: the way it faces, col }) in the order they are painted, over its
  // rails and legs (`rods`: [colour, width, its lines]). A `detail` is left
  // out when it's far away: it needs that many pixels a metre.
  function thing(x, y, z, rad) { return { x, y, z, rad, faces: [], rods: [], cols: [] }; }
  function face(s, pts, paint, o = {}) {
    const [a, b, c] = pts, u = b.map((v, i) => v - a[i]), w = c.map((v, i) => v - a[i]);
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...n) || 1, m = pts[0].map((_, i) => pts.reduce((t, p) => t + p[i], 0) / pts.length);
    // (faces look outwards, away from the thing's middle, unless told)
    const out = o.n || [m[0] - s.x, m[1] - s.y, m[2] - s.z];
    const k = (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0 ? -1 : 1) / l;
    n = n.map((v) => v * k);
    // (seen from where nx x + ny y + nz z is over `at`)
    s.faces.push({ a: pts.flat(), nx: n[0], ny: n[1], nz: n[2], at: n[0] * m[0] + n[1] * m[1] + n[2] * m[2], col: alike(s.cols, o.lit ? paint : tone(paint, n, m, o.k)), detail: o.detail || 0 });
  }
  // (sides: which to build, x0 x1 y0 y1 top bottom)
  function box(s, x0, x1, y0, y1, z0, z1, paint, sides = 'lrfbt') {
    if (sides.includes('b')) face(s, [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], paint, { n: [0, 1, 0] });
    if (sides.includes('f')) face(s, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], paint, { n: [0, -1, 0] });
    if (sides.includes('l')) face(s, [[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]], paint, { n: [-1, 0, 0] });
    if (sides.includes('r')) face(s, [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], paint, { n: [1, 0, 0] });
    if (sides.includes('t')) face(s, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], paint, { n: [0, 0, 1] });
    if (sides.includes('u')) face(s, [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], paint, { n: [0, 0, -1] });
  }

  // straight rods, all in one go: the ink round them, then their colours
  function drawRods(ctx, r, rods, px, ink) {
    const trace = (list) => { for (const [a, b] of list) { const g = segment(r, a, b); if (g) { ctx.moveTo(g[0].x, g[0].y); ctx.lineTo(g[1].x, g[1].y); } } };
    ctx.beginPath();
    for (const [, , list] of rods) trace(list);
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(0.8, rods[0][1] * px) + ink * 1.6; ctx.stroke();
    for (const [col, w, list] of rods) { ctx.beginPath(); trace(list); ctx.strokeStyle = col; ctx.lineWidth = Math.max(0.8, w * px); ctx.stroke(); }
  }
  const FINE = [3.2, 2.3, 1];   // by graphics level: how much closer a detail has to be
  const seen = [];
  function drawThing(ctx, r, s) {
    const c = r.cam, v = toCam(c, s.x, s.y, s.z);
    if (v.z < -s.rad) return;
    const px = c.f / Math.max(1, v.z);   // pixels a metre
    if (v.z > s.rad) {
      const x = c.cx + v.x * px, y = c.cy - v.y * px, q = 1.35 * s.rad * px;
      if (x + q < 0 || x - q > r.W || y + q < 0 || y - q > r.H) return;
    }
    seen.length = 0;
    const fine = FINE[r.quality];
    for (const f of s.faces) if ((!f.detail || px >= f.detail * fine) && c.x * f.nx + c.y * f.ny + c.z * f.nz > f.at) seen.push(f);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const ink = clamp(px * 0.05, 0.7, 2.2);
    if (s.rods.length) drawRods(ctx, r, s.rods, px, ink);
    // the ink round all of it, then each face over that
    ctx.beginPath();
    let any = false;
    for (const f of seen) if (!f.detail) any = add(ctx, r, f.a, true) || any;
    if (!any) return;
    ctx.strokeStyle = INK; ctx.lineWidth = ink * 2; ctx.stroke();
    for (let i = 0; i < seen.length;) {
      const col = seen[i].col;
      ctx.beginPath(); any = false;
      do any = add(ctx, r, seen[i++].a) || any; while (i < seen.length && seen[i].col === col);
      if (any) { ctx.fillStyle = col; ctx.fill(); }
    }
  }

  // ---------------- cars ----------------
  // side: the body's outline from the nose back, [along, up]; cab: the
  // windows' foot and the roof, front to back, and the roof's height
  const KINDS = {
    sedan: { len: 4.5, wid: 1.8, side: [[0, 0.5], [0.1, 0.68], [1.3, 0.88], [3.7, 0.98], [4.42, 0.94], [4.5, 0.6]], cab: [1.15, 1.95, 3.0, 3.85, 1.43] },
    coupe: { len: 4.4, wid: 1.86, side: [[0, 0.4], [0.16, 0.55], [1.6, 0.82], [3.6, 0.92], [4.34, 0.9], [4.4, 0.55]], cab: [1.35, 2.3, 2.8, 4.0, 1.2], bar: 1 },
    hatch: { len: 3.9, wid: 1.74, side: [[0, 0.55], [0.1, 0.74], [1.0, 0.94], [3.4, 1.02], [3.84, 1.0], [3.9, 0.6]], cab: [0.85, 1.6, 3.1, 3.8, 1.5] },
    suv: { len: 4.6, wid: 1.88, side: [[0, 0.7], [0.08, 0.92], [1.2, 1.06], [3.9, 1.12], [4.54, 1.1], [4.6, 0.7]], cab: [1.05, 1.75, 4.05, 4.5, 1.74], bar: 1 },
    van: { len: 4.7, wid: 1.9, side: [[0, 0.72], [0.08, 0.95], [0.6, 1.08], [4.0, 1.12], [4.66, 1.1], [4.7, 0.7]], cab: [0.45, 1.3, 4.5, 4.64, 2.0], blind: 1 },
    pickup: { len: 5.0, wid: 1.88, side: [[0, 0.7], [0.08, 0.92], [1.3, 1.04], [3.0, 1.06], [4.94, 1.04], [5.0, 0.66]], cab: [1.15, 1.8, 2.85, 3.05, 1.72], bed: 1 },
  };
  const NAMES = Object.keys(KINDS), LOW = ['sedan', 'coupe', 'hatch'];
  // (dark on purpose: a pale car would pull the eye off the ball)
  const PAINTS = ['#3d4d9a', '#6b2f6e', '#256a7c', '#7a5a44', '#4d5478', '#5b3f96', '#2f6656', '#8a3a48'];
  const GLASS = '#1a2348', SHINE = '#4a689f';

  function wheel(s, X, u, v, side, z, rad, col, detail) {
    const pts = [];
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; pts.push([X(u + Math.cos(a) * rad), v, z + Math.sin(a) * rad]); }
    face(s, pts, col, { n: [0, side, 0], lit: 1, detail });
  }
  // A kind's outline from the side, for the ball to bounce off (CT.setScenery):
  // [[u, z], ...] from the nose, the body's beltline with the cabin over it.
  function carProfile(K) {
    const side = K.side, [c0, c1, c2, c3, top] = K.cab;
    const at = (P, u) => { for (let i = 1; i < P.length; i++) if (u <= P[i][0]) { const [a, b] = [P[i - 1], P[i]]; return a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0] || 1); } return P[P.length - 1][1]; };
    const cab = [[c0, at(side, c0)], [c1, top], [c2, top], [c3, at(side, c3)]];
    const us = [...new Set([...side.map((q) => q[0]), c0, c1, c2, c3])].sort((a, b) => a - b);
    return us.map((u) => [u, u > c0 && u < c3 ? Math.max(at(side, u), at(cab, u)) : at(side, u)]);
  }
  // the flat court's cars and walls, for the physics
  function scenery() {
    for (const q of CARS) if (!q.kind) buildCar(q);
    return { x: LOT_X, cars: CARS.map((q) => { const K = KINDS[q.kind]; return { x: q.x, y: q.y, face: q.sx, len: K.len, wid: K.wid, prof: carProfile(K) }; }) };
  }
  function buildCar(q) {
    const near = CARS.filter((o) => o.kind && Math.hypot(o.x - q.x, o.y - q.y) < 6);
    const pick = (list, h, key) => { const left = list.filter((v) => !near.some((o) => o[key] === v)), from = left.length ? left : list; return from[Math.floor(hash(h) * from.length)]; };
    // (only low cars behind the baseline, right under the chase camera)
    q.kind = pick(Math.abs(q.x) < 8 ? LOW : NAMES, q.k * 4.3 + q.sx * 1.7, 'kind');
    q.pink = hash(q.k * 5.1) > 0.5;   // the colour of its lights underneath and round the wheels
    q.paint = pick(PAINTS, q.k * 2.6 + q.sx * 4.3, 'paint');
    const K = KINDS[q.kind], L = K.len, w = K.wid / 2, covered = hash(q.k * 8.3 + q.sx) < 0.16;
    const paint = covered ? '#5d5a78' : q.paint, s = thing(q.x, q.y, 0.75, 3.1);
    const X = (u) => q.x + q.sx * (u - L / 2);   // the nose points at the court
    const Y = q.y, low = covered ? 0.08 : 0.24, side = K.side, cab = K.cab;
    const belt = (u) => { for (let i = 1; i < side.length; i++) if (u <= side[i][0]) { const [a, b] = [side[i - 1], side[i]]; return a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]); } return side[side.length - 1][1]; };
    const quad = (u0, z0, u1, z1, w0 = w, w1 = w0) => [[X(u0), Y - w0, z0], [X(u0), Y + w0, z0], [X(u1), Y + w1, z1], [X(u1), Y - w1, z1]];
    for (const d of [-1, 1]) face(s, [[X(0.08), Y + d * w, low], ...side.map(([u, z]) => [X(u), Y + d * w, z]), [X(L - 0.08), Y + d * w, low]], paint, { n: [0, d, 0], k: 0.92 });
    face(s, quad(0.08, low, 0, side[0][1]), paint, { n: [-q.sx, 0, 0] });
    face(s, quad(L - 0.08, low, L, side[side.length - 1][1]), paint, { n: [q.sx, 0, 0] });
    for (let i = 1; i < side.length; i++) {
      const [a, b] = [side[i - 1], side[i]];
      face(s, quad(a[0], a[1], b[0], b[1]), paint, { n: [(-q.sx * (b[1] - a[1])) / 0.2, 0, 1], k: 1.12 });
    }
    // sills, wheels
    if (!covered) for (const d of [-1, 1]) {
      face(s, [[X(0.12), Y + d * w, low], [X(0.05), Y + d * w, low + 0.13], [X(L - 0.05), Y + d * w, low + 0.13], [X(L - 0.12), Y + d * w, low]], '#1a1830', { n: [0, d, 0], lit: 1, detail: 14 });
      for (const u of [0.86, L - 0.9]) {
        wheel(s, X, u, Y + d * w, d, 0.36, 0.42, INK);
        wheel(s, X, u, Y + d * w, d, 0.34, 0.32, '#2a2848', 6);
        wheel(s, X, u, Y + d * w, d, 0.34, 0.2, q.pink ? '#ff4fc0' : '#3fdcff', 14);
        wheel(s, X, u, Y + d * w, d, 0.34, 0.15, '#4b4a70', 14);
      }
      // (a door line and the fold along the side that catches the light)
      const z = belt(L * 0.55);
      face(s, [[X(1.35), Y + d * w, z - 0.17], [X(L - 0.5), Y + d * w, z - 0.13], [X(L - 0.5), Y + d * w, z - 0.17]], tone(paint, [0, d * 0.6, 0.8], [q.x, Y + d * w, 0.8], 1.5), { n: [0, d, 0], lit: 1, detail: 18 });
    }
    // lights: a pair or a bar at the nose, a red bar at the tail
    if (!covered) {
      const z = side[0][1], e = 0.012;
      const bar = (u, z0, z1, y0, y1, col, n, detail) => face(s, [[X(u), Y + y0, z0], [X(u), Y + y1, z0], [X(u), Y + y1, z1], [X(u), Y + y0, z1]], col, { n: [n * q.sx, 0, 0], lit: 1, detail });
      face(s, quad(-e, low + 0.05, -e, z - 0.16, w - 0.25), '#141128', { n: [-q.sx, 0, 0], lit: 1, detail: 14 });
      if (K.bar) bar(-e, z - 0.07, z, -w + 0.06, w - 0.06, '#d8f4ff', -1, 5);
      else for (const d of [-1, 1]) bar(-e, z - 0.13, z - 0.01, d * (w - 0.06), d * (w - 0.5), '#ffeec2', -1, 5);
      const t = side[side.length - 1][1];
      bar(L + e, t - 0.06, t + 0.05, -w + 0.08, w - 0.08, '#ff3b52', 1, 5);
    }
    if (K.bed) face(s, quad(3.2, 1.07, 4.8, 1.06, w - 0.14), '#141128', { n: [0, 0, 1], lit: 1 });
    // the cabin, narrowing to the roof
    const [b0, r0, r1, b1, top] = cab, wb = w - 0.07, wt = w - (K.blind ? 0.16 : 0.3), z0 = belt(b0) - 0.02, z1 = belt(b1) - 0.02;
    face(s, quad(b1, z1, r1, top, wb, wt), paint, { n: [q.sx, 0, 0.4] });
    face(s, quad(b0, z0, r0, top, wb, wt), paint, { n: [-q.sx, 0, 0.6] });
    for (const d of [-1, 1]) {
      const at = (f, h) => { const zb = z0 + (z1 - z0) * f, u = (b0 + (b1 - b0) * f) * (1 - h) + (r0 + (r1 - r0) * f) * h; return [X(u), Y + d * (wb + (wt - wb) * h + 0.004), zb + (top - zb) * h]; };
      face(s, [at(0, 0), at(0, 1), at(1, 1), at(1, 0)], paint, { n: [0, d, 0.2] });
      if (covered) continue;
      const panes = K.blind ? [[0.05, 0.25]] : K.bed ? [[0.08, 0.92]] : [[0.05, 0.5], [0.55, 0.94]];
      for (const [f0, f1] of panes) {
        face(s, [at(f0, 0.12), at(f0, 0.86), at(f1, 0.86), at(f1, 0.12)], GLASS, { n: [0, d, 0.2], lit: 1, detail: 7 });
        const m = f0 + (f1 - f0) * 0.3, g = (f1 - f0) * 0.22;
        face(s, [at(m, 0.12), at(m + g, 0.86), at(m + g * 2, 0.86), at(m + g, 0.12)], SHINE, { n: [0, d, 0.2], lit: 1, detail: 20 });
      }
    }
    face(s, quad(r0, top, r1, top, wt), paint, { n: [0, 0, 1], k: 1.15 });
    if (!covered) {
      const pane = (u0, h0, u1, h1, y0, y1, y2, y3, n, col, detail) => {
        const P = (k, y) => [X(u0 + (u1 - u0) * k) + n * 0.012, Y + y * (wb + (wt - wb) * k), h0 + (h1 - h0) * k + 0.006];
        face(s, [P(0.1, y0), P(0.88, y1), P(0.88, y2), P(0.1, y3)], col, { n: [n, 0, 0.5], lit: 1, detail });
      };
      pane(b0, z0, r0, top, -0.88, -0.86, 0.86, 0.88, -q.sx, GLASS, 6);
      pane(b0, z0, r0, top, -0.5, -0.1, 0.25, -0.15, -q.sx, SHINE, 14);
      if (!K.blind) pane(b1, z1, r1, top, -0.86, -0.82, 0.82, 0.86, q.sx, GLASS, 6);
    } else for (const f of [0.3, 0.62]) {
      // (folds in the cover)
      for (const d of [-1, 1]) face(s, [[X(L * f), Y + d * w, low], [X(L * f + 0.08), Y + d * w, belt(L * f)], [X(L * f + 0.3), Y + d * w, low]], tone(paint, [0, d, 0], [q.x, Y, 0.5], 0.82), { n: [0, d, 0], lit: 1, detail: 10 });
    }
    q.thing = s; q.half = [L / 2, w]; q.dark = covered;
  }

  // ---------------- what else stands on the roof ----------------
  function sign(s, at, text, col, size) { s.sign = { at, text, col, size }; }
  const THINGS = (() => {
    const out = [];
    const put = (s) => { out.push(s); return s; };
    // drink machines against the far left bays, facing down the court
    [[-11.5, '#ff4fc0', '#ffd2f1'], [-10.25, '#3fdcff', '#d4f7ff']].forEach(([x, col, pale], i) => {
      const s = put(thing(x + 0.55, 13.9, 1, 1.5)), y = 13.4;
      box(s, x, x + 1.1, y, y + 0.9, 0, 2, i ? '#2f6f96' : '#8f3f86');
      const pane = (x0, x1, z0, z1, c, d) => face(s, [[x + x0, y - 0.01, z0], [x + x1, y - 0.01, z0], [x + x1, y - 0.01, z1], [x + x0, y - 0.01, z1]], c, { n: [0, -1, 0], lit: 1, detail: d });
      pane(0.08, 0.8, 0.62, 1.72, pale, 0.1);
      for (const z of [0.98, 1.34]) pane(0.08, 0.8, z, z + 0.05, INK, 9);
      for (let k = 0; k < 9; k++) pane(0.14 + (k % 3) * 0.22, 0.27 + (k % 3) * 0.22, 0.68 + Math.floor(k / 3) * 0.36, 0.9 + Math.floor(k / 3) * 0.36, ['#ff4f7a', '#2f9bd8', '#f0a63c', '#6d4fd8'][(k + i * 2) % 4], 13);
      pane(0.08, 1.02, 1.8, 1.93, col, 5);
      pane(0.88, 1.0, 0.9, 1.5, col, 11);
      pane(0.15, 0.75, 0.2, 0.42, INK, 9);
      s.pool = [x + 0.55, y - 0.8, 1.5, col];
    });
    // the lift up from the street, in the far right bays, and the big stair tower beyond the cars
    {
      const s = put(thing(11, 13.2, 1.5, 3.2));
      box(s, 9.2, 12.8, 12.1, 14.3, 0, 2.9, '#5b5680');
      box(s, 9.05, 12.95, 11.95, 14.45, 2.9, 3.08, '#8b84b8');
      for (const [y, d] of [[12.09, -1], [14.31, 1]]) {
        const pane = (x0, x1, z0, z1, c, k) => face(s, [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], c, { n: [0, d, 0], lit: 1, detail: k });
        pane(11.1, 12.5, 0, 2.2, INK, 0.1); pane(11.2, 11.78, 0.05, 2.1, '#8fd9e8', 0.1); pane(11.82, 12.4, 0.05, 2.1, '#6fbfd6', 0.1);
        pane(11.1, 12.5, 2.3, 2.42, '#3fdcff', 6);
      }
      sign(s, [[9.4, 12.05, 2.45], [10.8, 12.05, 2.45], [9.4, 12.05, 1.4]], 'P4', '#ffb04a');
      s.pool = [11.8, 11.3, 1.7, '#7fe9ff'];
      const t = put(thing(20, 11.2, 2, 5.2));
      box(t, 17, 23, 8, 14.5, 0, 4.2, '#4d4a70'); box(t, 16.8, 23.2, 7.8, 14.7, 4.2, 4.45, '#7d78a6');
      face(t, [[18.4, 7.98, 0], [19.8, 7.98, 0], [19.8, 7.98, 2.3], [18.4, 7.98, 2.3]], INK, { n: [0, -1, 0], lit: 1, detail: 0.1 });
      face(t, [[18.5, 7.97, 2.5], [19.7, 7.97, 2.5], [19.7, 7.97, 2.72], [18.5, 7.97, 2.72]], '#3fff9a', { n: [0, -1, 0], lit: 1, detail: 3 });
      sign(t, [[20.2, 7.9, 3.7], [22.6, 7.9, 3.7], [20.2, 7.9, 1.8]], 'P4', '#3fdcff');
    }
    // cooling units
    for (const [x, y] of [[-20, 12.5], [-23.8, 12.5], [-17, 4], [24, -4], [18, -8]]) {
      const s = put(thing(x, y, 0.8, 2));
      box(s, x - 1.4, x + 1.4, y - 1, y + 1, 0.15, 1.6, '#6a6a92');
      for (let k = 0; k < 5; k++) face(s, [[x - 1.2, y - 1.01, 0.4 + k * 0.22], [x + 1.2, y - 1.01, 0.4 + k * 0.22], [x + 1.2, y - 1.01, 0.48 + k * 0.22], [x - 1.2, y - 1.01, 0.48 + k * 0.22]], '#1b1934', { n: [0, -1, 0], lit: 1, detail: 9 });
      const fan = []; for (let i = 0; i < 12; i++) fan.push([x + Math.cos((i / 12) * TAU) * 0.75, y + Math.sin((i / 12) * TAU) * 0.75, 1.61]);
      face(s, fan, '#1b1934', { n: [0, 0, 1], lit: 1, detail: 5 });
    }
    // the umpire's chair by the net post
    {
      const x = -7.55, s = put(thing(x, 0, 1.2, 1.5)), col = '#b9b4dc', dim = '#7f79ab';
      const back = [], front = [];
      for (const y of [0.42, -0.42]) {
        back.push([[x - 0.42, y, 0], [x - 0.24, y * 0.7, 1.72]], [[x - 0.33, y * 0.86, 0.8], [x + 0.33, y * 0.86, 0.8]]);
        front.push([[x + 0.42, y, 0], [x + 0.24, y * 0.7, 1.72]], [[x - 0.28, y * 0.8, 2.05], [x + 0.26, y * 0.8, 2.05]]);
      }
      for (const z of [0.45, 0.85, 1.25]) front.push([[x + 0.42 - z * 0.105, -0.4 + z * 0.07, z], [x + 0.42 - z * 0.105, 0.4 - z * 0.07, z]]);
      s.rods.push([dim, 0.05, back], [col, 0.05, front]);
      box(s, x - 0.3, x + 0.3, -0.34, 0.34, 1.72, 1.8, '#c94f97');
      box(s, x - 0.34, x - 0.28, -0.34, 0.34, 1.8, 2.45, '#c94f97');
    }
    return out;
  })();

  // ---------------- lamps ----------------
  for (const l of LAMPS) {
    const [x, y, col] = l, hx = x * 0.75, d = Math.sign(hx - x), s = thing(x, y, 0.4, 1);
    box(s, x - 0.27, x + 0.27, y - 0.27, y + 0.27, 0, 0.62, '#8c88b0');
    for (let k = 0; k < 2; k++) face(s, [[x - 0.27, y - 0.275, 0.1 + k * 0.28], [x + 0.27, y - 0.275, 0.2 + k * 0.28], [x + 0.27, y - 0.275, 0.33 + k * 0.28], [x - 0.27, y - 0.275, 0.23 + k * 0.28]], '#c98a2c', { n: [0, -1, 0], lit: 1, detail: 9 });
    const h = thing(hx, y, 7.45, 1);
    box(h, hx - 0.5, hx + 0.5, y - 0.22, y + 0.22, 7.42, 7.62, '#7d79a4', 'lrfbt');
    face(h, [[hx - 0.5, y - 0.22, 7.42], [hx + 0.5, y - 0.22, 7.42], [hx + 0.5, y + 0.22, 7.42], [hx - 0.5, y + 0.22, 7.42]], '#fff3dc', { n: [0, 0, -1], lit: 1 });
    l.parts = { base: s, head: h, hx, d, pole: tone('#7a76a2', [d, 0, 0], [x, y, 4.5]), dark: '#2c2948', glow: col };
  }
  function drawLamp(ctx, r, l) {
    const [x, y] = l, p = l.parts, far = proj(r, x, y, 4);
    // (far off, its pole and arm are one thin line)
    const thin = !far.behind && far.s * 0.13 < 3;
    const tube = (a, b, w) => {
      const g = segment(r, a, b);
      if (!g) return;
      const W = clamp(w * (g[0].s + g[1].s) * 0.5, 1.4, 40), ink = clamp(W * 0.3, 0.7, 2.2);
      ctx.lineCap = 'butt';
      for (const [col, lw, dx] of W < 3 ? [[INK, W + ink * 2, 0], [p.pole, W, 0]] : [[INK, W + ink * 2, 0], [p.dark, W, 0], [p.pole, W * 0.42, W * 0.26 * p.d * r.cam.R.x]]) {
        ctx.strokeStyle = col; ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(g[0].x + dx, g[0].y); ctx.lineTo(g[1].x + dx, g[1].y); ctx.stroke();
      }
    };
    if (thin) {
      const a = proj(r, x, y, 0.6), b = proj(r, x, y, 7.52), e = proj(r, p.hx, y, 7.52), W = Math.max(1.4, far.s * 0.12), ink = clamp(W * 0.3, 0.7, 2.2);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(e.x, e.y);
      ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
      ctx.strokeStyle = INK; ctx.lineWidth = W + ink * 2; ctx.stroke();
      ctx.strokeStyle = p.pole; ctx.lineWidth = W; ctx.stroke();
    } else tube([x, y, 0.6], [x, y, 7.55], 0.13);
    drawThing(ctx, r, p.base);
    if (!thin) tube([x, y, 7.52], [p.hx, y, 7.52], 0.09);
    const h = proj(r, p.hx, y, 7.42);
    if (h.behind) return;
    const gr = Math.max(12, 1.5 * h.s);
    if (r.quality) ctx.drawImage(glowSprite(r, p.glow, 0.55), h.x - gr, h.y - gr * 0.8, gr * 2, gr * 1.6);
    drawThing(ctx, r, p.head);
    // the lit tube under it, a hair thick at least
    const g = segment(r, [p.hx - 0.44, y, 7.4], [p.hx + 0.44, y, 7.4]);
    if (!g) return;
    ctx.lineCap = 'round';
    for (const [col, w] of [[p.glow, Math.max(2.4, 0.15 * h.s)], ['#fff6e6', Math.max(1, 0.07 * h.s)]]) {
      ctx.strokeStyle = col; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(g[0].x, g[0].y + 1); ctx.lineTo(g[1].x, g[1].y + 1); ctx.stroke();
    }
  }

  // ---------------- the ground ----------------
  // Everything painted flat on it that never changes, a colour at a time:
  // each is filled in one go. `least` and `most`: the graphics levels it shows
  // at. Nothing is painted where the court's own paint goes over it.
  const flat = (...p) => { const a = []; for (const [x, y] of p) a.push(x, y, 0); return a; };
  const rect = (x0, y0, x1, y1) => flat([x0, y0], [x1, y0], [x1, y1], [x0, y1]);
  const disc = (x, y, rad, n = 28, wob = 0, seed = 0, sx = 1) => {
    const a = [];
    for (let i = 0; i < n; i++) { const t = (i / n) * TAU, k = rad * (1 + wob * (Math.sin(t * 3 + seed) + 0.6 * Math.sin(t * 5 + seed * 2.3))); a.push(x + Math.cos(t) * k * sx, y + Math.sin(t) * k, 0); }
    return a;
  };
  // a box with rounded corners, m bigger all round
  const pad = (x, y, hx, hy, m) => {
    const a = [];
    for (let i = 0; i < 16; i++) { const t = ((i + 0.5) / 16) * TAU; a.push(x + Math.sign(Math.cos(t)) * hx + Math.cos(t) * m, y + Math.sign(Math.sin(t)) * hy + Math.sin(t) * m, 0); }
    return a;
  };
  // the part of a flat shape inside x0 to x1, y0 to y1
  function cut(a, x0, y0, x1, y1) {
    for (const [ax, d, lim] of [[0, 1, x1], [0, -1, -x0], [1, 1, y1], [1, -1, -y0]]) {
      const out = [], n = a.length / 3;
      for (let i = 0; i < n; i++) {
        const p = a.slice(i * 3, i * 3 + 3), k = ((i + 1) % n) * 3, q = a.slice(k, k + 3), u = lim - d * p[ax], v = lim - d * q[ax];
        if (u >= 0) out.push(...p);
        if (u >= 0 !== v >= 0) { const t = u / (u - v); out.push(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, 0); }
      }
      a = out;
    }
    return a;
  }
  const within = (a, hx, hy) => cut(a, -hx, -hy, hx, hy);
  const CW = COURT.DW + 1.2, CL = COURT.HL + 2.5;   // the painted court's half size
  // what of it lies round the court, in up to four pieces
  const FAR = 99;
  const outside = (a) => [[-FAR, -FAR, -CW, FAR], [CW, -FAR, FAR, FAR], [-CW, CL, CW, FAR], [-CW, -FAR, CW, -CL]].map((b) => cut(a, ...b)).filter((p) => p.length);
  // a shape that takes its area out of the one round it (wound the other way)
  const hole = (a) => { const o = []; for (let i = a.length - 3; i >= 0; i -= 3) o.push(a[i], a[i + 1], a[i + 2]); return o; };
  // The court's paint, bold like a street court's: arrowheads up the middle,
  // stripes down the sides and a bright edge. Close in tone, so the ball
  // always stands out, and matt: no shine.
  function paintCourt(over) {
    const S = COURT.SW, L = COURT.HL;
    const clip = (list, hx, hy) => list.map((a) => within(a, hx, hy)).filter((a) => a.length);
    const slash = [], seams = [], edge = [], scuffs = [], flecks = [];
    const arrows = [];
    for (const d of [-1, 1]) {
      // arrowheads pointing at the net
      for (let y = -1.3; y < L; y += 3.2) arrows.push(flat([-S, d * (y + 2.3)], [0, d * y], [S, d * (y + 2.3)], [S, d * (y + 3.9)], [0, d * (y + 1.6)], [-S, d * (y + 3.9)]));
      for (const sx of [-1, 1]) for (let y = -2.4; y < 16; y += 2.4) slash.push(flat([sx * CW, d * y], [sx * CW, d * (y + 1.2)], [sx * S, d * (y + 1.2 + 1.7)], [sx * S, d * (y + 1.7)]));
      // where feet slide: along the baseline
      for (let i = 0; i < 16; i++) {
        const x = (hash(i * 3.3 + d) - 0.5) * 8, y = d * (L - 0.9 + hash(i * 7.1 + d) * 2.2), q = 0.35 + hash(i * 1.9) * 0.7, b = (hash(i * 5.3 + d) - 0.5) * 0.5, w = 0.02 + hash(i * 9.1) * 0.025;
        scuffs.push(flat([x - q, y], [x, y + b * q + w], [x + q, y + b * 0.4], [x, y + b * q - w]));
      }
      for (let i = 0; i < 90; i++) {
        const x = (hash(i * 2.3 + d * 7) - 0.5) * 2 * CW, y = d * (0.6 + hash(i * 4.7 + d) * (CL - 0.9)), q = 0.03 + hash(i * 8.9) * 0.05;
        flecks.push(flat([x - q, y], [x, y + 0.018], [x + q, y], [x, y - 0.018]));
      }
    }
    for (const [x0, y0, x1, y1] of [[-CW, -CL, CW, -CL + 0.14], [-CW, CL - 0.14, CW, CL], [-CW, -CL, -CW + 0.14, CL], [CW - 0.14, -CL, CW, CL]]) edge.push(rect(x0, y0, x1, y1));
    for (let x = -4; x <= 4; x += 4) seams.push(rect(x - 0.02, -CL, x + 0.02, CL));
    for (let y = LOT_BACK; y < LOT_EDGE; y += 3.9) if (Math.abs(y) < CL) seams.push(rect(-CW, y - 0.02, CW, y + 0.02));
    over.push([PAINT.arrow, 0, clip(arrows, S, L)]);
    // (the stripes only outside the singles lines)
    over.push([PAINT.stripe, 1, clip(slash, CW, CL)]);
    over.push([PAINT.edge, 0, edge], ['rgba(6,10,34,0.2)', 1, seams], ['rgba(190,225,255,0.16)', 2, scuffs], ['rgba(200,230,255,0.13)', 2, flecks]);
  }
  let GROUND = null;   // [colour, least, shapes]: the deck, then what is over the court's paint
  function buildGround() {
    for (const q of CARS) if (!q.thing) buildCar(q);
    const deck = [], over = [];
    // slabs of the deck, a few a shade apart, and the joints between them
    const slabs = [], joints = [], tar = [], tyres = [], bays = [], lane = [];
    for (let x = -LOT_X; x < LOT_X; x += 4) for (let y = LOT_BACK; y < LOT_EDGE; y += 3.9) if (hash(x * 1.7 + y * 3.1) > 0.62) slabs.push(...outside(rect(x, y, x + 4, Math.min(LOT_EDGE, y + 3.9))));
    for (let x = -LOT_X; x <= LOT_X; x += 4) joints.push(...outside(rect(x - 0.025, LOT_BACK, x + 0.025, LOT_EDGE)));
    for (let y = LOT_BACK; y < LOT_EDGE; y += 3.9) joints.push(...outside(rect(-LOT_X, y - 0.03, LOT_X, y + 0.03)));
    for (let i = 0; i < 14; i++) {
      const x = (hash(i * 13.3) > 0.5 ? 1 : -1) * (8.2 + hash(i * 4.9) * 4.6), y = -16 + hash(i * 17.9) * 32;
      tar.push(disc(x, y, 0.35 + hash(i * 2.2) * 0.4, 16, 0.16, i * 9, 1.3));
    }
    for (const sx of [-1, 1]) for (let y = -19.5; y <= LOT_EDGE - 0.5; y += STALL_W) bays.push(rect(sx * STALL_IN, y - 0.05, sx * STALL_OUT, y + 0.05));
    for (const sx of [-1, 1]) {
      for (let y = LOT_BACK + 0.5; y < LOT_EDGE - 0.4; y += 1.7) lane.push(rect(sx * COURT.PARK - 0.05, y, sx * COURT.PARK + 0.05, Math.min(LOT_EDGE, y + 0.95)));
      let n = sx < 0 ? 1 : 21;
      for (let y = -19.5; y < LOT_EDGE - STALL_W; y += STALL_W, n++) {
        // tyre marks swinging out of a bay into the lane
        if (hash(n * 5.7) > 0.55) for (const o of [-0.75, 0.75]) {
          let p = null;
          for (let i = 0; i <= 7; i++) {
            const t = i / 7, a = [sx * (11.5 - 4.4 * t), y + STALL_W / 2 + o + t * t * 2.2];
            if (p) tyres.push(flat([p[0], p[1] - 0.09], [a[0], a[1] - 0.09], [a[0], a[1] + 0.09], [p[0], p[1] + 0.09]));
            p = a;
          }
        }
      }
    }
    deck.push(['#211f3a', 2, slabs], ['#13111f', 1, joints], ['#15131f', 1, tar], ['rgba(8,6,18,0.45)', 2, tyres]);
    deck.push(['#77759a', 0, bays], ['#b98a2e', 0, lane]);
    // Pools of lamp light, in steps, on the deck and (a little stronger) on
    // the court. They're big and see-through, so there are fewer of them at the
    // lower graphics levels, and at the highest each step is a ring round the next.
    const pools = [];
    for (const col of new Set(HEADS.map((l) => l.on))) {
      const at = HEADS.filter((l) => l.on === col), discs = ([rad, n]) => at.map((l) => disc(l.x, l.y, rad, n));
      const [far, mid, mid2] = [[6.2, 32], [4.1, 28], [2.4, 20]].map(discs);
      const ring = (part, out, inn) => out.flatMap((o, i) => [...part(o), ...(inn ? part(inn[i]).map(hole) : [])]);
      const inside = (o) => { const p = within(o, CW, CL); return p.length ? [p] : []; };
      deck.push([hexA(col, 0.08), 0, ring(outside, mid), 1], [hexA(col, 0.08), 2, ring(outside, far, mid)], [hexA(col, 0.154), 2, ring(outside, mid, mid2)], [hexA(col, 0.221), 2, ring(outside, mid2)]);
      pools.push([hexA(col, 0.12), 0, ring(inside, mid), 1], [hexA(col, 0.12), 2, ring(inside, mid, mid2)], [hexA(col, 0.261), 2, ring(inside, mid2)]);
    }
    // the cars' shadows, and the light from under them
    const glow = { pink: [[], []], blue: [[], []] }, dark = [];
    for (const q of CARS) {
      if (Math.abs(q.x) < 8) continue;   // (the row behind the baseline: drawCar)
      const [hx, hy] = q.half;
      dark.push(pad(q.x, q.y, hx - 0.15, hy - 0.15, 0.3));
      if (q.dark) continue;
      const g = q.pink ? glow.pink : glow.blue;
      g[0].push(pad(q.x, q.y, hx - 0.2, hy - 0.2, 0.95)); g[1].push(pad(q.x, q.y, hx - 0.2, hy - 0.2, 0.6));
    }
    deck.push(['rgba(255,63,180,0.16)', 2, glow.pink[0]], ['rgba(255,63,180,0.24)', 0, glow.pink[1]], ['rgba(37,217,255,0.12)', 2, glow.blue[0]], ['rgba(37,217,255,0.2)', 0, glow.blue[1]]);
    deck.push(['#0b0818', 0, dark]);

    paintCourt(over);
    // hatched to keep the way in clear, where the cars come up to the court
    const hatch = [];
    for (const d of [-1, 1]) for (let x = -5.4; x < 5; x += 1.1) hatch.push(flat([x, d * (CL + 0.45)], [x + 0.5, d * (CL + 0.45)], [x + 1.6, d * (CL + 1.75)], [x + 1.1, d * (CL + 1.75)]));
    for (const d of [-1, 1]) for (const y of [CL + 0.33, CL + 1.75]) hatch.push(rect(-5.6, d * y, 6.3, d * (y + 0.12)));
    deck.splice(4, 0, ['#372d51', 1, hatch]);
    const small = THINGS.filter((s) => s.pool).map((s) => [hexA(s.pool[3], 0.16), 1, [disc(s.pool[0], s.pool[1], s.pool[2])]]);
    GROUND = { deck, over, pools, small };
  }
  function paintFlat(ctx, r, list) {
    for (const [col, least, shapes, most] of list) {
      if (r.quality < least || r.quality > most) continue;
      ctx.beginPath();
      let any = false;
      for (const a of shapes) any = add(ctx, r, a, false, 0.3) || any;
      if (any) { ctx.fillStyle = col; ctx.fill(); }
    }
  }
  const fill = (ctx, r, a, col) => { ctx.beginPath(); if (add(ctx, r, a)) { ctx.fillStyle = col; ctx.fill(); } };

  // the wall round the roof: panels, each lit by the lamps near it
  const WALLS = [];
  const join = (list, a, col) => { const c = alike(list.map((p) => p[0]), col), p = list.find((q) => q[0] === c); if (p) p[2].push(a); else list.push([c, 0, [a]]); };
  for (const [y, d] of [[LOT_EDGE, -1], [LOT_BACK, 1]]) {
    const w = { y, d, panels: [], tops: [], gaps: [] };
    for (let x = -LOT_X; x < LOT_X; x += 3.5) {
      join(w.panels, [x, y, 0, x + 3.5, y, 0, x + 3.5, y, 1, x, y, 1], tone('#6b5f98', [0, d, 0], [x + 1.75, y, 0.5]));
      join(w.tops, [x, y, 1, x + 3.5, y, 1, x + 3.5, y - d * 0.35, 1, x, y - d * 0.35, 1], tone('#9187c4', [0, 0, 1], [x + 1.75, y, 1]));
      w.gaps.push([x - 0.04, y, 0, x + 0.04, y, 0, x + 0.04, y, 0.9, x - 0.04, y, 0.9]);
    }
    WALLS.push(w);
  }
  const SIDE_WALLS = [-1, 1].map((sx) => {
    const x = sx * LOT_X, out = { sx, x, panels: [] };
    for (let y = LOT_BACK; y < LOT_EDGE; y += 3.9) join(out.panels, [x, y, 0, x, y + 3.9, 0, x, y + 3.9, 1, x, y, 1], tone('#6b5f98', [-sx, 0, 0], [x, y + 2, 0.5]));
    return out;
  });
  function drawWalls(ctx, r) {
    const c = r.cam;
    for (const w of SIDE_WALLS) {
      if ((c.x - w.x) * w.sx > 0) continue;
      paintFlat(ctx, r, w.panels);
      neonLine(ctx, r, [w.x, LOT_BACK, 1], [w.x, LOT_EDGE, 1], PAL.guide, 0.05);
    }
    for (const w of WALLS) {
      if ((c.y - w.y) * w.d < 0) continue;
      paintFlat(ctx, r, w.tops); paintFlat(ctx, r, w.panels);
      if (r.quality) {
        ctx.beginPath(); let any = false;
        for (const a of w.gaps) any = add(ctx, r, a) || any;
        if (any) { ctx.fillStyle = INK; ctx.fill(); }
        // light off the strip, down the wall
        fill(ctx, r, [-LOT_X, w.y, 0.62, LOT_X, w.y, 0.62, LOT_X, w.y, 1, -LOT_X, w.y, 1], 'rgba(37,217,255,0.16)');
      }
      neonLine(ctx, r, [-LOT_X, w.y, 1], [LOT_X, w.y, 1], PAL.guide, 0.05);
    }
  }
  // a lit tube seen from afar: its glow, the tube, and white down its middle
  function neonLine(ctx, r, a, b, col, w) {
    const g = segment(r, a, b);
    if (!g) return;
    const px = Math.max(1.4, w * Math.min(60, (g[0].s + g[1].s) / 2));
    ctx.lineCap = 'butt';
    for (const [c, k] of [[hexA(col, 0.22), 4], [col, 1.3], ['#e6fcff', 0.45]]) {
      ctx.strokeStyle = c; ctx.lineWidth = px * k;
      ctx.beginPath(); ctx.moveTo(g[0].x, g[0].y); ctx.lineTo(g[1].x, g[1].y); ctx.stroke();
    }
  }

  function drawLot(ctx, r) {
    if (!GROUND) buildGround();
    fill(ctx, r, rect(-LOT_X, LOT_BACK, LOT_X, LOT_EDGE), DECK);
    paintFlat(ctx, r, GROUND.deck);
    if (r.quality) paintFlat(ctx, r, GROUND.small);
    drawWalls(ctx, r);
  }

  const LINES = (() => {
    const D = COURT.DW, L = COURT.HL, S = COURT.SW;
    return [
      [-D, -L, D, -L], [-D, L, D, L],
      [-D, -L, -D, L], [D, -L, D, L],
      [-S, -L, -S, L], [S, -L, S, L],
      [-S, -COURT.SL, S, -COURT.SL], [-S, COURT.SL, S, COURT.SL],
      [0, -COURT.SL, 0, COURT.SL],
      [0, -L, 0, -L + 0.3], [0, L, 0, L - 0.3],
    ].map(([x1, y1, x2, y2]) => {   // each cut into pieces: where they end, and the way across the line
      const len = Math.hypot(x2 - x1, y2 - y1), n = Math.ceil(len / 2.4), ends = [];
      for (let i = 0; i <= n; i++) ends.push({ x: x1 + ((x2 - x1) * i) / n, y: y1 + ((y2 - y1) * i) / n, s: 1 });
      return { nx: -(y2 - y1) / len, ny: (x2 - x1) / len, ends };
    });
  })();
  const NET_TOP = [];
  for (let i = 0; i <= 24; i++) { const x = -COURT.POST_X + (2 * COURT.POST_X * i) / 24; NET_TOP.push([x, 0, CT.netHeight(x)]); }
  // the net's shadow from a lamp: its top edge, thrown onto the court
  const netShadow = (l) => {
    const a = [];
    for (const [x, , h] of NET_TOP) { const k = HEAD_Z / (HEAD_Z - h); a.push(l.x + (x - l.x) * k, l.y - l.y * k, 0); }
    a.push(COURT.POST_X, 0, 0, -COURT.POST_X, 0, 0);
    return a;
  };
  const NET_SHADOWS = [HEADS[2], HEADS[3]].map(netShadow);

  function drawCourt(ctx, r) {
    const S = COURT.SW, L = COURT.HL;
    fill(ctx, r, rect(-CW, -CL, CW, CL), PAINT.out);
    fill(ctx, r, rect(-S, -L, S, L), PAINT.in);
    paintFlat(ctx, r, GROUND.over);
    paintFlat(ctx, r, GROUND.pools);
    for (const a of NET_SHADOWS) fill(ctx, r, a, 'rgba(5,4,20,0.26)');
    // Each line is a lit strip set in the court: the dark channel it sits in
    // and its glow, then the strip, then white down its middle close up. Each
    // is painted flat, so it narrows with distance like the court does and
    // stays put as you move or turn. Far away a strip is kept at least a
    // pixel or so wide; long lines are cut into short pieces so that width
    // can change along them. All the pieces of a pass are filled in one go.
    for (const l of LINES) for (const p of l.ends) p.s = sizeAt(r, p.x, p.y, 0);
    for (const [half, minPx, col, least] of LINE_PASSES) {
      if (r.quality < least) continue;
      const wide = (p) => Math.max(half, minPx / p.s);
      ctx.beginPath();
      for (const { nx, ny, ends } of LINES) {
        let a = ends[0], aw = wide(a);
        for (let i = 1; i < ends.length; i++) {
          const b = ends[i], bw = wide(b);
          // (one long piece will do for as far as it's its own width)
          if (aw === half && bw === half && i + 1 < ends.length && wide(ends[i + 1]) === half) continue;
          addGroundQuad(ctx, r, a.x + nx * aw, a.y + ny * aw, b.x + nx * bw, b.y + ny * bw, b.x - nx * bw, b.y - ny * bw, a.x - nx * aw, a.y - ny * aw);
          a = b; aw = bw;
        }
      }
      ctx.fillStyle = col;
      ctx.fill();
    }
  }
  const LINE_PASSES = [[0.4, 4, 'rgba(60,215,255,0.1)', 1], [0.17, 2.2, 'rgba(37,217,255,0.26)', 0], [0.075, 1.1, PAINT.slot, 2], [0.045, 0.65, PAL.line, 0], [0.016, 0.1, '#f2ffff', 2]];

  // ---------------- the net ----------------
  function drawNet(ctx, r) {
    const X = COURT.POST_X, near = sizeAt(r, 0, 0, 1);
    ctx.beginPath();
    if (add(ctx, r, [-X, 0, 0, ...NET_TOP.flat(), X, 0, 0])) { ctx.fillStyle = 'rgba(120,30,110,0.2)'; ctx.fill(); }
    // the mesh
    const run = (a, b) => { const g = segment(r, a, b); if (g) { ctx.moveTo(g[0].x, g[0].y); ctx.lineTo(g[1].x, g[1].y); } };
    ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255,150,220,0.3)';
    ctx.lineWidth = clamp(near * 0.012, 0.6, 1.4);
    ctx.beginPath();
    const n = r.quality === 2 ? 56 : 36, rows = r.quality === 2 ? 6 : 5;
    for (let i = 0; i <= n; i++) { const x = -X + (2 * X * i) / n; run([x, 0, 0], [x, 0, CT.netHeight(x)]); }
    for (let k = 1; k < rows; k++) for (let i = 0; i < 24; i += 4) {
      const a = NET_TOP[i], b = NET_TOP[Math.min(24, i + 4)];
      run([a[0], 0, (a[2] * k) / rows], [b[0], 0, (b[2] * k) / rows]);
    }
    ctx.stroke();
    // the strap that holds its middle down
    const strap = (h, w) => [-w, 0, 0, w, 0, 0, w, 0, h, -w, 0, h];
    fill(ctx, r, strap(COURT.NET_C, 0.045), INK); fill(ctx, r, strap(COURT.NET_C, 0.025), '#ffb3e2');
    // the tape: its glow, ink, the lit band and the light along its top edge
    const w = Math.max(2.2, 0.085 * near);
    const top = (dz) => { ctx.beginPath(); for (let i = 0; i < 24; i++) { const a = NET_TOP[i], b = NET_TOP[i + 1]; run([a[0], 0, a[2] + dz], [b[0], 0, b[2] + dz]); } };
    ctx.lineCap = 'round';
    top(-0.035);
    ctx.strokeStyle = 'rgba(255,63,180,0.2)'; ctx.lineWidth = w * 4; ctx.stroke();
    ctx.strokeStyle = INK; ctx.lineWidth = w + 1.6; ctx.stroke();
    ctx.strokeStyle = PAL.net; ctx.lineWidth = w; ctx.stroke();
    top(-0.012);
    ctx.strokeStyle = '#ffd0ee'; ctx.lineWidth = w * 0.3; ctx.stroke();
    // the posts
    for (const x of [-X, X]) {
      const h = CT.netHeight(x) + 0.08, g = segment(r, [x, 0, 0], [x, 0, h]);
      if (!g) continue;
      const pw = Math.max(2.4, 0.13 * g[0].s), dx = pw * 0.24 * Math.sign(-x) * r.cam.R.x;
      ctx.lineCap = 'butt';
      for (const [col, lw, o] of [[INK, pw + 2.2, 0], ['#5b2a78', pw, 0], ['#c76bd0', pw * 0.4, dx]]) {
        ctx.strokeStyle = col; ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(g[0].x + o, g[0].y); ctx.lineTo(g[1].x + o, g[1].y); ctx.stroke();
      }
      ctx.fillStyle = PAL.net; ctx.beginPath(); ctx.arc(g[1].x, g[1].y, pw * 0.72, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffe3f5'; ctx.beginPath(); ctx.arc(g[1].x, g[1].y - pw * 0.12, pw * 0.34, 0, TAU); ctx.fill();
    }
  }

  // ---------------- things with a lit sign ----------------
  // lettering on a flat panel: a corner, along its top and down its side
  function drawSign(ctx, r, g) {
    const [a, b, c] = g.at.map((p) => proj(r, p[0], p[1], p[2]));
    if (a.behind || b.behind || c.behind || (r.cam.y - g.at[0][1]) > 0 || Math.abs(b.x - a.x) < 9) return;
    const W = 100, H = 100 * Math.hypot(g.at[2][2] - g.at[0][2]) / (g.at[1][0] - g.at[0][0]);
    ctx.save();
    ctx.transform((b.x - a.x) / W, (b.y - a.y) / W, (c.x - a.x) / H, (c.y - a.y) / H, a.x, a.y);
    ctx.font = '900 84px Tektur, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = hexA(g.col, 0.25); ctx.lineWidth = 16; ctx.strokeText(g.text, W / 2, H / 2);
    ctx.fillStyle = g.col; ctx.fillText(g.text, W / 2, H / 2);
    ctx.restore();
  }
  function drawProp(ctx, r, s) {
    drawThing(ctx, r, s);
    if (s.sign && r.quality) drawSign(ctx, r, s.sign);
  }
  function drawCar(ctx, r, q) {
    // the row behind the near baseline is right under the chase camera, where
    // a roof would fill the foot of the screen
    if (Math.abs(q.x) < 8) {
      if (r.view === 'chase' && r.cam.F.y > 0) return;
      fill(ctx, r, pad(q.x, q.y, q.half[0] - 0.15, q.half[1] - 0.15, 0.3), '#0b0818');
    }
    drawThing(ctx, r, q.thing);
  }

  // ---------------- sky and city ----------------
  // Painted once into strips about three screens wide; each frame copies the
  // slice in view as the camera turns. A strip goes round a whole number of
  // times in a full turn, so it always joins up: on an upright phone it takes
  // three. The moon isn't on it, or there would be three of them (Rahul,
  // 2026-12-29); it's a picture of its own, hung in one place. The far strip
  // has the sky and the distant towers. The towers across town and the near roofs are strips of
  // their own that slide a little as you run, so the city has depth (at the
  // lowest graphics level it's all painted on the one strip).
  const SKY = [[0, '#04061a'], [0.45, '#0d1038'], [0.72, '#241757'], [0.9, '#5a2672'], [1, '#97407c']];
  // How far off each row is, in metres: as far as a building 20 m wide would
  // be to look as wide as they're drawn. Any nearer and a row slides too fast
  // for its size, and looks cut loose from the one behind it (Rahul, 2026-12-29).
  const MID_AWAY = 450, NEAR_AWAY = 200;
  const LIGHTS = ['#ffcf8a', '#7fe4ff', '#ff86d2', '#b9a8ff'];

  // lit windows down a tower, in one of a few patterns, mostly one colour
  function windows(ctx, x, top, w, bot, seed, a, size) {
    const col = LIGHTS[Math.floor(hash(seed * 1.3) * 5) % 4], kind = Math.floor(hash(seed * 2.9) * 4), gx = size * 2.1, gy = size * 2.7;
    const n = Math.max(1, Math.floor((w - size * 1.6) / gx)), x0 = x + (w - (n - 1) * gx - size) / 2;
    ctx.fillStyle = hexA(col, a);
    for (let row = 0, y = top + size * 2.4; y < bot; row++, y += gy) {
      if (kind === 0) { if (hash(seed + row * 3.1) > 0.62) { const i = Math.floor(hash(seed + row) * n * 0.5); ctx.fillRect(x0 + i * gx, y, (n - 1 - i) * gx * (0.4 + 0.6 * hash(row + seed * 3)) + size, size * 1.1); } continue; }
      for (let i = 0; i < n; i++) {
        const h = hash(seed * 7 + i * 12.9 + row * 4.7);
        if (kind === 1 ? h > 0.72 : kind === 2 ? hash(seed + i * 5.3) > 0.55 && h > 0.25 : h > 0.86) ctx.fillRect(x0 + i * gx, y, size, size * 1.3);
      }
    }
  }
  // what a flat roof has on it, in outline
  function roofBits(ctx, x, top, w, seed, k) {
    const h = hash(seed * 3.7);
    if (h < 0.3) { ctx.fillRect(x + w * 0.2, top - 5 * k, w * 0.35, 5 * k); ctx.fillRect(x + w * 0.66, top - 3 * k, w * 0.16, 3 * k); } else if (h < 0.55) {   // a mast
      ctx.fillRect(x + w * 0.5 - 0.6 * k, top - 17 * k, 1.2 * k, 17 * k); ctx.fillRect(x + w * 0.5 - 3 * k, top - 11 * k, 6 * k, 0.9 * k); ctx.fillRect(x + w * 0.5 - 2 * k, top - 14 * k, 4 * k, 0.9 * k);
    } else if (h < 0.75) {   // a water tank on legs
      const c = x + w * 0.62, q = 4.4 * k;
      ctx.beginPath(); ctx.moveTo(c - q, top - 5 * k); ctx.lineTo(c - q, top - 12 * k); ctx.lineTo(c, top - 15.5 * k); ctx.lineTo(c + q, top - 12 * k); ctx.lineTo(c + q, top - 5 * k); ctx.closePath(); ctx.fill();
      ctx.fillRect(c - q * 0.8, top - 5 * k, 1 * k, 5 * k); ctx.fillRect(c + q * 0.8 - k, top - 5 * k, 1 * k, 5 * k);
    } else if (h < 0.88) { ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x + w * 0.5, top - w * 0.35); ctx.lineTo(x + w, top); ctx.fill(); }
  }

  function buildSky(r) {
    const cv = r.sky, W = r.W, c = r.cam, turn = TAU * c.f, sw = turn / Math.max(1, Math.round(turn / (W * 3)));
    // where the horizon sits for the camera's usual pitch
    // (built tall enough for the first-person view, whose horizon sits lower)
    const hz = Math.min(r.H, Math.max(c.cy - c.f * 0.317, c.cy + c.f * 0.3));
    const city = Math.max(86, r.H * 0.215), k = city / 168;   // how tall the towers get
    const below = Math.ceil(c.f * 0.2), H = Math.round(hz + below);
    cv.width = Math.round(sw * r.dpr); cv.height = Math.round(H * r.dpr);
    const own = r.quality > 0, D = { W, sw, hz, H, city, k, below };
    const start = (cv, x, y) => { const ctx = cv.getContext('2d'); ctx.setTransform(r.dpr, 0, 0, r.dpr, -x, -y); return ctx; };
    // a strip of its own, from `up` above the horizon to the foot of the sky
    const strip = (name, up) => {
      const o = r[name] || (r[name] = { cv: document.createElement('canvas') });
      o.h = Math.ceil(up + below); o.hz = o.h - below;
      o.cv.width = cv.width; o.cv.height = Math.round(o.h * r.dpr);
      return start(o.cv, 0, 0);
    };
    farSky(start(cv, 0, 0), r, D, false);
    if (own) {
      midTowers(strip('midRow', city), r, sw, r.midRow.hz, below, city, k);
      nearRoofs(strip('nearRow', city * 0.75), sw, r.nearRow.hz, below, city, k);
    }
    // The moon with the bit of sky round it, cloud and towers in front and all,
    // to go over the same bit of the strip
    const m = r.moon || (r.moon = { cv: document.createElement('canvas') }), at = moonAt(r, D), R = at.r * 2.7 + 2;
    const x0 = Math.floor((at.x - R) * r.dpr), y0 = Math.max(0, Math.floor((at.y - R) * r.dpr));
    m.cv.width = Math.ceil(R * 2 * r.dpr); m.cv.height = Math.max(1, Math.min(cv.height, Math.ceil((at.y + R) * r.dpr)) - y0);
    farSky(start(m.cv, x0, y0), r, D, true);
    const u = sw / cv.width, v = H / cv.height;   // (a pixel of the strip, as it's shown)
    Object.assign(m, { x: x0 * u, y: y0 * v, w: m.cv.width * u, h: m.cv.height * v });
    r.skyTurn = turn; r.skyW = sw; r.skyH = H; r.skyHz = hz; r.rows = own;
    // (painted again: see pen.js drawImage)
    r.sky.key = m.cv.key = r.painted = (r.painted || 0) + 1;
    if (own) r.midRow.cv.key = r.nearRow.cv.key = r.painted;
  }

  const moonAt = (r, { W, hz, city }) => ({ x: W * 1.79, y: hz - city * 1.02, r: Math.max(13, Math.min(W, r.H) * 0.052) });
  // Where on the strip a cloud or a landmark goes, given in screens: the first
  // two are the view down the court, and the third takes up what is left
  const lay = (q, W, sw) => (q < 2 ? q * W : W * 2 + (q - 2) * (sw - W * 2));
  // The sky and what is far off in it, with the moon or without; at the lowest
  // graphics level the nearer rows too
  function farSky(ctx, r, { W, sw, hz, H, city, k, below }, moon) {
    const sky = ctx.createLinearGradient(0, hz - r.H * 0.62, 0, hz);
    for (const [t, col] of SKY) sky.addColorStop(t, col);
    ctx.fillStyle = sky; ctx.fillRect(0, 0, sw, H);
    // stars, a few of them bright enough to sparkle
    for (let i = 0; i < 420; i++) {
      const x = hash(i * 1.7) * sw, y = hz - city * 0.5 - hash(i * 2.3 + 9) * Math.max(40, hz - city * 0.5), big = hash(i * 7.7) > 0.95;
      if (y < 0) continue;
      ctx.fillStyle = `rgba(226,232,255,${0.2 + hash(i * 5.1) * 0.6})`;
      if (big) { ctx.beginPath(); for (let q = 0; q < 8; q++) { const a = (q / 8) * TAU, d = q % 2 ? 0.7 : 3.4 * k + 0.6; ctx.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d); } ctx.fill(); } else ctx.fillRect(x, y, 1.1, 1.1);
    }
    if (moon) drawMoon(ctx, moonAt(r, { W, hz, city }));
    // flat banks of cloud, lit from below by the city
    for (let i = 0; i < 11; i++) {
      const x = lay((i / 11 + hash(i * 4.1) * 0.06) * 3, W, sw), y = hz - city * (0.42 + hash(i * 2.7) * 0.95), w = city * (0.5 + hash(i * 6.1) * 0.8), h = w * 0.075;
      for (const [col, dy] of [['rgba(150,62,140,0.5)', h * 0.42], ['rgba(52,30,100,0.92)', 0]]) {
        ctx.fillStyle = col; ctx.beginPath();
        for (let q = 0; q < 5; q++) { const f = q / 4 - 0.5, d = h * (1.7 - Math.abs(f) * 2.4) * (0.8 + hash(i + q * 3) * 0.5); for (const o of [0, -sw, sw]) { ctx.moveTo(x + o + f * w, y); ctx.ellipse(x + o + f * w, y + dy - d * 0.35, w * 0.17, Math.max(1, d), 0, 0, TAU); } }
        ctx.fill();
      }
    }
    // far towers, nearly lost in the haze
    r.beacons = [];
    const far = Math.round(sw / (city * 0.105));
    for (let i = 0; i < far; i++) {
      const w = (sw / far) * (0.7 + hash(i * 3.3) * 0.8), x = (i / far) * sw, h = city * (0.3 + hash(i * 5.9) * 0.42);
      ctx.fillStyle = '#4a2670'; ctx.fillRect(x, hz - h, w, H); roofBits(ctx, x, hz - h, w, i + 200, k * 0.8);
    }
    hazeOver(ctx, sw, hz - city * 0.45, hz, '#7c3478', 0.75);
    landmarks(ctx, r, W, sw, hz, city, k);
    if (r.quality) { ctx.fillStyle = FOG; ctx.fillRect(0, hz + below * 0.6, sw, H); } else { midTowers(ctx, r, sw, hz, below, city, k); nearRoofs(ctx, sw, hz, below, city, k); }
  }

  // the moon, with rings of haze round it
  function drawMoon(ctx, { x: mx, y: my, r: mr }) {
    for (const [d, a] of [[2.7, 0.05], [2.05, 0.06], [1.5, 0.09]]) { ctx.fillStyle = `rgba(214,190,255,${a})`; ctx.beginPath(); ctx.arc(mx, my, mr * d, 0, TAU); ctx.fill(); }
    ctx.save();
    ctx.beginPath(); ctx.arc(mx, my, mr, 0, TAU); ctx.fillStyle = '#b9a6e6'; ctx.fill(); ctx.clip();
    ctx.fillStyle = '#f4ecff'; ctx.beginPath(); ctx.arc(mx + mr * 0.2, my - mr * 0.14, mr * 0.98, 0, TAU); ctx.fill();
    ctx.fillStyle = '#d3c4f2';
    for (const [x, y, d] of [[-0.25, -0.35, 0.2], [0.3, 0.1, 0.26], [-0.1, 0.42, 0.14], [0.5, -0.45, 0.11], [-0.5, 0.1, 0.1]]) { ctx.beginPath(); ctx.arc(mx + x * mr, my + y * mr, d * mr, 0, TAU); ctx.fill(); }
    ctx.restore();
  }

  // the glow of the city in front of a row
  function hazeOver(ctx, sw, y0, y1, col, a) { const g = ctx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, hexA(col, 0)); g.addColorStop(1, hexA(col, a)); ctx.fillStyle = g; ctx.fillRect(0, y0, sw, 4000); }

  // the towers across town: each a dark face, a paler side towards the moon
  function midTowers(ctx, r, sw, hz, below, city, k) {
    const H = hz + below, mid = Math.round(sw / (city * 0.152));
    r.roofLights = [];
    for (let i = 0; i < mid; i++) {
      const w = (sw / mid) * (0.66 + hash(i * 2.1) * 0.6), x = (i / mid) * sw + hash(i * 8.8) * 5, h = city * (0.2 + hash(i * 3 + 0.4) ** 1.4 * 0.62), top = hz - h, step = hash(i * 6.6) > 0.6 ? w * 0.18 : 0;
      ctx.fillStyle = '#23123f';
      ctx.fillRect(x, top, w, H); roofBits(ctx, x + step, top - step, w - step * 2, i + 40, k);
      if (step) ctx.fillRect(x + step, top - step * 1.4, w - step * 2, step * 1.5);
      ctx.fillStyle = '#3a2162'; ctx.fillRect(x + w * 0.82, top, w * 0.18, H);
      ctx.fillStyle = '#6b3f94'; ctx.fillRect(x, top, w, Math.max(0.8, 1.1 * k));
      windows(ctx, x, top, w * 0.82, hz + 6, i + 11, 0.42, 1.5 * Math.max(1, k));
      if (hash(i * 9.3) > 0.78) r.roofLights.push([x + w / 2, top - hz - 18 * k * (hash((i + 40) * 3.7) < 0.55 && hash((i + 40) * 3.7) >= 0.3 ? 1 : 0.1), i]);
    }
    hazeOver(ctx, sw, hz - city * 0.2, hz + 4, '#5c2468', 0.6);
    ctx.fillStyle = FOG; ctx.fillRect(0, hz + below * 0.6, sw, H);
  }

  // a few big shapes to know the skyline by
  function landmarks(ctx, r, W, sw, hz, city, k) {
    const body = '#2a1550', edge = '#7d469f';
    // a broadcast tower with lit decks
    for (const x of [W * 1.6, lay(2.75, W, sw)]) {
      const h = city * 1.12, y = hz - h, half = (q) => (q > 0.8 ? 0.9 : q > 0.5 ? 0.9 + (0.8 - q) * 7 : 3 + (0.5 - q) * 15) * k;
      const mast = (a, b) => { ctx.beginPath(); for (const q of [1, 0.8, 0.5, 0.2, 0]) ctx.lineTo(x + half(q) * a, hz - h * q); for (const q of [0, 0.2, 0.5, 0.8, 1]) ctx.lineTo(x + half(q) * b, hz - h * q); ctx.fill(); };
      ctx.fillStyle = body; mast(-1, 1); ctx.fillStyle = edge; mast(0.45, 1);
      for (const [q, w, t] of [[0.77, 6, 3.4], [0.6, 11, 6.4], [0.34, 9, 4.6]]) {
        const py = hz - h * q, W2 = w * k, T = t * k;
        const pod = (a, b) => { ctx.beginPath(); for (const [u, v] of [[0.72, -0.7], [1, 0], [0.5, 1]]) ctx.lineTo(x + W2 * u * b, py + T * v); for (const [u, v] of [[0.5, 1], [1, 0], [0.72, -0.7]]) ctx.lineTo(x + W2 * u * a, py + T * v); ctx.fill(); };
        ctx.fillStyle = '#1e0e42'; pod(-1, 1); ctx.fillStyle = '#4a2a78'; pod(0.5, 1);
        ctx.fillStyle = '#ff6fc8'; ctx.fillRect(x - W2 * 0.78, py - 0.5 * k, W2 * 1.56, Math.max(1, k));
      }
      r.beacons.push([x, y - 2, 3]);
    }
    // a stepped block of terraces
    for (const x of [W * 1.13, lay(2.35, W, sw)]) {
      const w = 62 * k, h = city * 0.86;
      for (let i = 0; i < 5; i++) {
        const ww = w * (1 - i * 0.17), top = hz - h * (0.36 + i * 0.16);
        ctx.fillStyle = body; ctx.fillRect(x - ww / 2, top, ww, h);
        ctx.fillStyle = '#4b2a76'; ctx.fillRect(x + ww * 0.32, top, ww * 0.18, h);
        ctx.fillStyle = i % 2 ? '#48c9ea' : edge; ctx.fillRect(x - ww / 2, top, ww, Math.max(0.9, 1.3 * k));
      }
      windows(ctx, x - w * 0.42, hz - h * 0.5, w * 0.72, hz, 91, 0.35, 1.4 * Math.max(1, k));
    }
    // twin towers with bridges
    for (const x of [W * 1.93, W * 0.62]) {
      const h = city * 0.94, w = 11 * k;
      for (const d of [-1, 1]) {
        const q = x + d * 11 * k, top = hz - h * (d < 0 ? 1 : 0.9);
        ctx.fillStyle = body; ctx.beginPath(); ctx.moveTo(q - w / 2, hz + 8); ctx.lineTo(q - w / 2, top + 8 * k * (d < 0 ? 1 : 0)); ctx.lineTo(q + w / 2, top + 8 * k * (d < 0 ? 0 : 1)); ctx.lineTo(q + w / 2, hz + 8); ctx.fill();
        ctx.fillStyle = edge; ctx.fillRect(q + w * 0.3, top + 9 * k, w * 0.2, h);
        windows(ctx, q - w / 2, top + 10 * k, w * 0.8, hz, 70 + d, 0.4, 1.3 * Math.max(1, k));
      }
      ctx.fillStyle = '#4b2a76'; for (const q of [0.42, 0.68]) ctx.fillRect(x - 6 * k, hz - h * q, 12 * k, 3 * k);
      ctx.fillStyle = '#48c9ea'; for (const q of [0.42, 0.68]) ctx.fillRect(x - 6 * k, hz - h * q, 12 * k, 0.9 * k);
    }
  }

  function nearRoofs(ctx, sw, hz, below, city, k) {
    const bot = hz + below, N = Math.round(sw / (city * 0.257));
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < N; i++) {
      const w = (sw / N) * (pass ? 0.8 + hash(i * 4.4) * 0.5 : 0.7 + hash(i * 7.9) * 0.6), x = (i / N) * sw + (pass ? 0 : sw / N / 2);
      const top = hz - city * (pass ? -0.07 + hash(i * 2.2) * 0.2 : 0.06 + hash(i * 1.6) ** 2 * 0.42), seed = i + pass * 60;
      const body = pass ? '#100a26' : '#170d31';
      ctx.fillStyle = body; ctx.fillRect(x, top, w, bot - top); roofBits(ctx, x, top, w, seed + 9, k * 1.35);
      ctx.fillStyle = pass ? '#1c1240' : '#27174c'; ctx.fillRect(x + w * 0.86, top, w * 0.14, bot - top);
      ctx.fillStyle = pass ? '#3a2470' : '#4a2b7c'; ctx.fillRect(x - 1, top, w + 2, Math.max(1, 1.5 * k));
      windows(ctx, x, top + 4 * k, w * 0.86, bot, seed + 31, pass ? 0.3 : 0.36, 2.1 * Math.max(1, k));
      // neon signs down the walls of some
      if (!pass && hash(i * 5.7) > 0.5) {
        const col = ['#ff3fb4', '#25d9ff', '#ffb04a'][i % 3], sx = x + w * (hash(i * 3.9) > 0.5 ? 0.1 : 0.62), h = (18 + hash(i) * 14) * k, q = 6.4 * k, y = top + 6 * k;
        ctx.fillStyle = '#0a0618'; ctx.fillRect(sx, y, q, h);
        ctx.strokeStyle = hexA(col, 0.25); ctx.lineWidth = 3.4 * k; ctx.strokeRect(sx, y, q, h);
        ctx.strokeStyle = hexA(col, 0.85); ctx.lineWidth = Math.max(0.8, k); ctx.strokeRect(sx, y, q, h);
        ctx.fillStyle = hexA(col, 0.8);
        for (let g = 0, yy = y + 2.4 * k; yy + 3.4 * k < y + h; g++, yy += 5.2 * k) {   // made-up letters
          const v = Math.floor(hash(i * 3 + g * 1.7) * 4);
          ctx.fillRect(sx + 1.6 * k, yy, q - 3.2 * k, 0.9 * k);
          if (v !== 1) ctx.fillRect(sx + 1.6 * k, yy + 2.5 * k, q - 3.2 * k, 0.9 * k);
          if (v) ctx.fillRect(sx + (v > 2 ? 1.6 : 2.8) * k, yy, 0.9 * k, 3.4 * k);
        }
      }
    }
    const g = ctx.createLinearGradient(0, hz + below * 0.1, 0, bot);
    g.addColorStop(0, hexA(FOG, 0)); g.addColorStop(1, FOG);
    ctx.fillStyle = g; ctx.fillRect(0, hz + below * 0.1, sw, below);
  }

  const slices = (r, pan) => { const sw = r.skyW; return ((pan - r.W) % sw + sw) % sw - sw; };
  function drawSky(ctx, r) {
    // (an online guest plays the other way round, and has the same sky and
    // moon to look at as the host has: Rahul, 2026-12-29)
    const ahead = r.human === 1 ? Math.PI : 0;
    const c = r.cam, sw = r.skyW, horizon = c.cy + c.f * Math.tan(c.pitch);   // screen y of the horizon
    const oy = horizon - r.skyHz, pan = (ahead - c.yaw) * c.f + c.cx - r.W / 2;
    if (oy > 0) { ctx.fillStyle = SKY[0][1]; ctx.fillRect(0, 0, r.W, oy + 1); }
    if (oy + r.skyH < r.H) { ctx.fillStyle = FOG; ctx.fillRect(0, oy + r.skyH - 1, r.W, r.H); }
    const x0 = slices(r, pan);
    for (let x = x0; x < r.W; x += sw) ctx.drawImage(r.sky, x, oy, sw, r.skyH);
    const m = r.moon, turn = r.skyTurn;
    for (let x = ((pan - r.W + m.x + m.w) % turn + turn) % turn - m.w; x < r.W; x += turn) ctx.drawImage(m.cv, x, oy + m.y, m.w, m.h);
    // a nearer row: it slides the other way as you move, and stands taller
    // from lower down. How far it has moved, across and down
    const moved = (away) => [-((c.x * c.R.x + c.y * c.R.y) * c.f) / away, -((6.4 - c.z) * c.f) / away];
    const row = (o, [dx, dy]) => { const y = horizon - o.hz + dy; for (let x = slices(r, pan + dx); x < r.W; x += sw) ctx.drawImage(o.cv, x, y, sw, o.h); return y + o.h; };
    const mid = r.rows ? moved(MID_AWAY) : [0, 0];
    if (r.rows) row(r.midRow, mid);
    const now = performance.now() / 1000, put = (x, y, w, h, from = x0) => { for (let q = from + x; q < r.W; q += sw) if (q + w > 0) ctx.fillRect(q, y, w, h); };
    if (r.quality) {
      // warning lights on the tallest roofs
      ctx.fillStyle = '#ff4a5e';
      for (const [x, y, i] of r.beacons) if (CT.CALM || Math.sin(now * 1.7 + i * 1.3) > 0) put(x - 1.2, oy + y - 1.2, 2.4, 2.4);
      const x1 = slices(r, pan + mid[0]);
      for (const [x, y, i] of r.roofLights) if (CT.CALM || Math.sin(now * 1.7 + i * 1.3) > 0) put(x - 1.2, horizon + mid[1] + y - 1.2, 2.4, 2.4, x1);
      // traffic in the air, far off
      if (!CT.CALM) for (let i = 0; i < 15; i++) {
        const d = i % 2 ? 1 : -1, lane = Math.floor(i / 5), sp = 7 + hash(i * 3.1) * 5, x = (((hash(i * 7.3) * sw + now * sp * d) % sw) + sw) % sw;
        const y = horizon - (r.H * 0.215) * (0.5 + lane * 0.17) - Math.sin(x * 0.012 + lane) * 4;
        ctx.fillStyle = d > 0 ? 'rgba(255,120,130,0.3)' : 'rgba(255,226,170,0.28)'; put(x - (d > 0 ? 7 : 0), y, 7, 1);
        ctx.fillStyle = d > 0 ? 'rgba(255,140,150,0.85)' : 'rgba(255,238,200,0.85)'; put(x - 1, y - 0.4, 2, 1.8);
      }
    }
    if (!r.rows) return;
    const foot = row(r.nearRow, moved(NEAR_AWAY));
    if (foot < r.H) { ctx.fillStyle = FOG; ctx.fillRect(0, foot - 1, r.W, r.H); }
  }

  // ---------------- under the billboard ----------------
  // The sign stands on the roof of the building next door, on the far side
  // of the street: f is 1, or -1 for an online guest, who plays the other
  // way round; ca, sa: the way the sign is turned.
  const NEXT_H = 60;
  const nextDoor = {};   // for each f: its shapes on the court's own axes
  function buildNextDoor(f, ca, sa) {
    const B = BOARD, hw = (B.w + 8) / 2, hd = 7, top = -NEXT_DROP, bot = top - NEXT_H;
    // a corner from (u across the sign, v away from the court)
    const nx = -sa, ny = ca, P = (u, v, z) => [f * B.x + u * ca + v * nx, f * B.y + u * sa + v * ny, z];
    const quad = (...p) => p.flat();
    // the walls: [u0, v0, u1, v1, outward x, outward y]
    const walls = [[-hw, -hd, hw, -hd, -nx, -ny], [hw, -hd, hw, hd, ca, sa], [hw, hd, -hw, hd, nx, ny], [-hw, hd, -hw, -hd, -ca, -sa]].map(([u0, v0, u1, v1, ox, oy], wi) => {
      const at = (q, z) => P(u0 + (u1 - u0) * q, v0 + (v1 - v0) * q, z), m = at(0.5, 0), len = Math.hypot(u1 - u0, v1 - v0), blue = [], warm = [];
      // a few lit windows in its top floors
      for (let i = 0; i < 70; i++) {
        const w = hash(i * 3.1 + 0.7), c = hash(i * 7.7 + 2.3), z = top - 1.2 - Math.floor(hash(i * 5.3 + 1.9) * 9) * 3, w0 = w - 0.9 / len, w1 = w + 0.9 / len;
        if (c <= 0.22 && (w * 4 + wi) % 1 <= 0.6) (c < 0.06 ? blue : warm).push(quad(at(w0, z), at(w1, z), at(w1, z - 1.3), at(w0, z - 1.3)));
      }
      return { ox, oy, at: m[0] * ox + m[1] * oy, face: [[wi % 2 ? '#1d1440' : '#150d30', 0, [quad(at(0, top), at(1, top), at(1, bot), at(0, bot))]], ['rgba(127,228,255,0.5)', 0, blue], ['rgba(255,207,138,0.5)', 0, warm]] };
    });
    return { walls, mid: P(0, 0, top), roof: quad(P(-hw, -hd, top), P(hw, -hd, top), P(hw, hd, top), P(-hw, hd, top)),
      lit: quad(P(-hw * 0.8, -hd * 0.85, top), P(hw * 0.8, -hd * 0.85, top), P(hw * 0.72, 0, top), P(-hw * 0.72, 0, top)) };
  }
  function drawNextDoor(ctx, r, f, ca, sa) {
    const n = nextDoor[f] || (nextDoor[f] = buildNextDoor(f, ca, sa)), c = r.cam;
    for (const w of n.walls) if (c.x * w.ox + c.y * w.oy > w.at) paintFlat(ctx, r, w.face);
    // its roof, pink under the sign, with a parapet edge
    ctx.beginPath();
    if (add(ctx, r, n.roof, true)) {
      ctx.lineJoin = 'round';
      ctx.fillStyle = '#2a1c50'; ctx.fill();
      ctx.strokeStyle = '#43307a'; ctx.lineWidth = Math.max(1.2, proj(r, ...n.mid).s * 0.2); ctx.stroke();
    }
    fill(ctx, r, n.lit, 'rgba(255,63,180,0.16)');
  }
  // the steel that holds the sign up. at(u, z): a point on the sign, u from
  // 0 (left) to 1 (right)
  function drawBoardFrame(ctx, at) {
    const px = at(0.5, 0).s || 0, z = BOARD.z, foot = -NEXT_DROP, mid = (z + foot) / 2;
    const bars = (w, col, list) => {
      ctx.beginPath();
      for (const [a, b] of list) { const p = at(...a), q = at(...b); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); }
      ctx.strokeStyle = INK; ctx.lineWidth = Math.max(1.2, px * w) + 1.6; ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.2, px * w); ctx.stroke();
    };
    ctx.lineCap = 'butt';
    const braces = [], legs = [];
    for (const [u, v] of [[0.14, 0.32], [0.68, 0.86]]) {
      braces.push([[u, foot], [v, mid]], [[v, foot], [u, mid]], [[u, mid], [v, z]], [[v, mid], [u, z]], [[u, mid], [v, mid]]);
      legs.push([[u, foot], [u, z]], [[v, foot], [v, z]]);
    }
    bars(0.12, '#3d3369', braces); bars(0.24, '#54478a', legs);
    // the cabinet behind the picture, and the walkway under it
    const panel = (m, col) => { ctx.beginPath(); for (const [u, v] of [[0, 1], [1, 1], [1, 0], [0, 0]]) { const p = at(u ? 1 + m / BOARD.w : -m / BOARD.w, v ? z + BOARD.h + m : z - m); ctx.lineTo(p.x, p.y); } ctx.closePath(); ctx.fillStyle = col; ctx.fill(); };
    panel(0.3, INK); panel(0.22, '#2f2458'); panel(0, '#080616');
    bars(0.2, '#54478a', [[[-0.02, z - 0.35], [1.02, z - 0.35]]]);
  }

  // the neon tube round the picture (over the one in the picture, whose edges
  // step where its strips meet)
  function drawBoardTube(ctx, at) {
    const u = 8 / 520, v = (8 / 168) * BOARD.h, z0 = BOARD.z + v, z1 = BOARD.z + BOARD.h - v, w = Math.max(1.4, (at(0.5, z0).s || 0) * 0.19);
    ctx.beginPath();
    for (const [a, b] of [[u, z1], [1 - u, z1], [1 - u, z0], [u, z0]]) { const p = at(a, b); ctx.lineTo(p.x, p.y); }
    ctx.closePath();
    ctx.lineJoin = 'round';
    for (const [col, k] of [['rgba(255,63,180,0.25)', 2.6], [PAL.net, 1.25], ['#ffc4e8', 0.35]]) { ctx.strokeStyle = col; ctx.lineWidth = w * k; ctx.stroke(); }
  }

  CT.scene2d = { THINGS, PAINT, KINDS, carProfile, scenery, buildSky, drawSky, drawLot, drawCourt, drawNet, drawCar, drawLamp, drawProp, drawNextDoor, drawBoardFrame, drawBoardTube };
})();
