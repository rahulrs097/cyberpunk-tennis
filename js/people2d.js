// The players drawn in 2D: on the flat Cyberpunk court, on the menu's cards,
// and in the 3D themes with 3D players off. They move on the 3D players'
// skeleton (js/rig3d.js: planted feet, the strokes, the racket meeting the
// real ball) and are drawn in ink and flat colour over its joints, seen from
// wherever the camera is: every joint goes through the camera, and what is
// solid (trunk, head, mantle) is a stack of rings whose outline and shaded
// side are worked out from the eye and the lamps.
import { OctopusRig, PhilosopherRig, clamp01, lerp, smooth } from './rig3d.js';
import { Group, Quaternion, Vector3 } from './vec3.js';

const CT = window.CT;
const V3 = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const TAU = Math.PI * 2, UP = V3(0, 1, 0);
const wrap = (a) => a - TAU * Math.round(a / TAU);

// ---------------- the eye ----------------
// Model space is the rig's: metres, x to the player's left, y up, z the way
// they face. m takes it to the camera's own right, up and ahead.
let ctx = null;
const eye = { m: new Float64Array(12), f: 1, k: 1, cx: 0, cy: 0, at: V3(), ink: 1, fine: true, mid: true };
const light = { v: V3(), x: 0, y: 0, z: 0, left: '', right: '', shadows: [] };   // v: towards it, in model space; x, y, z: right, up, to the eye
const POOL = Array.from({ length: 2400 }, () => ({ x: 0, y: 0, s: 0, z: 0 }));   // (no garbage: projected points, used round and round)
let used = 0;
const pt = () => POOL[used = (used + 1) % POOL.length];

function pxyz(x, y, z) {
  const m = eye.m, o = pt(), Z = Math.max(0.25, m[8] * x + m[9] * y + m[10] * z + m[11]), s = eye.f / Z;
  o.x = eye.cx + (m[0] * x + m[1] * y + m[2] * z + m[3]) * s;
  o.y = eye.cy - (m[4] * x + m[5] * y + m[6] * z + m[7]) * s;
  o.s = s * eye.k; o.z = Z;
  return o;
}
const P = (v) => pxyz(v.x, v.y, v.z);

// c: a camera as render.js keeps it (x, y, z, its axes R, U, F, and f, cx, cy)
const axis = [0, 1, 2].map(() => ({ x: 0, y: 0, z: 0 }));
function look(c, root) {
  const k = root.scale.x, cy = Math.cos(root.rotation.y), sy = Math.sin(root.rotation.y), m = eye.m;
  const [ex, ey, ez] = axis;   // the model's axes on the court (x across, y up it, z height)
  ex.x = cy * k; ex.y = sy * k; ey.z = k; ez.x = sy * k; ez.y = -cy * k;
  const ox = root.position.x - c.x, oy = -root.position.z - c.y, oz = root.position.y - c.z;
  [c.R, c.U, c.F].forEach((a, i) => {
    axis.forEach((e, j) => { m[i * 4 + j] = a.x * e.x + a.y * e.y + a.z * e.z; });
    m[i * 4 + 3] = a.x * ox + a.y * oy + a.z * oz;
  });
  eye.f = c.f; eye.k = k; eye.cx = c.cx; eye.cy = c.cy;
  eye.at.set(-(ox * ex.x + oy * ex.y), -oz * k, -(ox * ez.x + oy * ez.y)).multiplyScalar(1 / (k * k));
}

// ---------------- the lamps ----------------
const rgb = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const LAMP_H = 7.4;
let lamps = null;   // [x, y, colour]: where each hangs
// Lit from where the lamps really are: the nearest count most, with some
// light always from above and from the eye's side, so no one is ever black
function lit(c, root) {
  if (!lamps) lamps = CT.R2D.LAMPS.map(([x, y, col]) => ({ x: x * 0.75, y, col: rgb(col), i: 0 }));
  const x = root.position.x, y = -root.position.z;
  let sum = 0, dx = 0, dy = 0, dz = 0;
  const L = [0, 0, 0, 0], R = [0, 0, 0, 0];
  for (const l of lamps) {
    const ax = l.x - x, ay = l.y - y, az = LAMP_H - 1.1, d = Math.hypot(ax, ay, az), w = l.i = 1 / (d * d);
    sum += w; dx += (ax / d) * w; dy += (ay / d) * w; dz += (az / d) * w;
    // (whose colour catches which edge)
    const side = (ax * c.R.x + ay * c.R.y) / d, to = side < 0 ? L : R, q = Math.abs(side) * w;
    for (let i = 0; i < 3; i++) to[i] += l.col[i] * q;
    to[3] += q;
  }
  // (shadows: the lamps that outshine the rest)
  light.shadows.length = 0;
  for (const l of lamps) { l.i /= sum; if (l.i > 0.17) light.shadows.push(l); }
  shine(c, root, dx / sum, dy / sum, dz / sum);
  for (const [k, o] of [['left', L], ['right', R]]) light[k] = o[3] > 0 ? rgba(o.slice(0, 3).map((v) => v / o[3]), 1) : '#3fdcff';
}
function shine(c, root, dx, dy, dz) {
  const F = c.F;
  dx = dx * 1.5 - F.x * 0.42; dy = dy * 1.5 - F.y * 0.42; dz = dz * 0.8 - F.z * 0.42;
  const n = Math.hypot(dx, dy, dz) || 1;
  dx /= n; dy /= n; dz /= n;
  light.x = dx * c.R.x + dy * c.R.y + dz * c.R.z; light.y = dx * c.U.x + dy * c.U.y + dz * c.U.z; light.z = -(dx * F.x + dy * F.y + dz * F.z);
  const cy = Math.cos(root.rotation.y), sy = Math.sin(root.rotation.y);
  light.v.set(dx * cy + dy * sy, dz, dx * sy - dy * cy);
}
const DIM = 0.3;   // surfaces turned further from the light than this are shaded

// ---------------- ink and paint ----------------
const INK = '#120a2a';
function fill(col) { ctx.fillStyle = col; ctx.fill(); }
function stroke(col, w) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke(); }
// the line round a shape, then its colour inside
function paint(col, ink = 1) { stroke(INK, 2 * ink * eye.ink); fill(col); }
// a lit tube of neon: its glow, then the tube, whiter in the middle close up
function neon(col, w, glow = 0.3) {
  const a = ctx.globalAlpha;
  if (eye.fine) { ctx.globalAlpha = a * glow * 0.32; stroke(col, w * 4.2); }
  if (eye.fine || (eye.mid && w > 1.2)) { ctx.globalAlpha = a * glow * 0.75; stroke(col, w * 2.2); ctx.globalAlpha = a; }
  stroke(col, w);
  if (eye.fine && w > 1.6) { ctx.globalAlpha = a * 0.65; stroke('#ffffff', w * 0.35); ctx.globalAlpha = a; }
}
// line widths and dots in metres, but never thinner than a hair on the screen
const thick = (p, m, least = 0.7) => Math.max(least, m * p.s);

const LX = new Float64Array(64), LY = new Float64Array(64), RX = new Float64Array(64), RY = new Float64Array(64);
// Adds a limb round the points A (projected), W its half width at each (m).
// A strip of it instead: from a to b across, -1 to 1 (each a number per point).
// open: its near end is left open, so no ink is drawn where it joins the body
function tube(A, W, a, b, n = A.length, open) {
  let tx = A[n - 1].x - A[0].x, ty = A[n - 1].y - A[0].y, l = Math.hypot(tx, ty);
  if (l > 1e-3) { tx /= l; ty /= l; } else { tx = 0; ty = 1; }
  let t0 = 0, t1 = 0;
  for (let i = 0; i < n; i++) {
    const p = A[i], u = A[i ? i - 1 : 0], v = A[i < n - 1 ? i + 1 : i], dx = v.x - u.x, dy = v.y - u.y, w = W[i] * p.s;
    l = Math.hypot(dx, dy);
    if (l > 0.25) { tx = dx / l; ty = dy / l; }
    if (!i) t0 = Math.atan2(ty, tx);
    const f = a ? b[i] * w : w, g = a ? a[i] * w : -w;
    LX[i] = p.x - ty * f; LY[i] = p.y + tx * f; RX[i] = p.x - ty * g; RY[i] = p.y + tx * g;
  }
  t1 = Math.atan2(ty, tx);
  ctx.moveTo(LX[0], LY[0]);
  for (let i = 1; i < n - 1; i++) ctx.quadraticCurveTo(LX[i], LY[i], (LX[i] + LX[i + 1]) / 2, (LY[i] + LY[i + 1]) / 2);
  ctx.lineTo(LX[n - 1], LY[n - 1]);
  if (a) ctx.lineTo(RX[n - 1], RY[n - 1]);
  else ctx.arc(A[n - 1].x, A[n - 1].y, W[n - 1] * A[n - 1].s, t1 + Math.PI / 2, t1 - Math.PI / 2, true);
  for (let i = n - 2; i > 0; i--) ctx.quadraticCurveTo(RX[i], RY[i], (RX[i] + RX[i - 1]) / 2, (RY[i] + RY[i - 1]) / 2);
  ctx.lineTo(RX[0], RY[0]);
  if (open) return;
  if (!a) ctx.arc(A[0].x, A[0].y, W[0] * A[0].s, t0 - Math.PI / 2, t0 - Math.PI * 1.5, true);
  ctx.closePath();
}
function dot(p, r) { ctx.moveTo(p.x + r, p.y); ctx.arc(p.x, p.y, r, 0, TAU, true); }
function line(A, n = A.length) { ctx.moveTo(A[0].x, A[0].y); trail(A, n); }
// carries the line there is on to and through A
function trail(A, n = A.length) {
  ctx.lineTo(A[0].x, A[0].y);
  for (let i = 1; i < n - 1; i++) ctx.quadraticCurveTo(A[i].x, A[i].y, (A[i].x + A[i + 1].x) / 2, (A[i].y + A[i + 1].y) / 2);
  ctx.lineTo(A[n - 1].x, A[n - 1].y);
}
// a closed shape through (nearly) all of A, its corners rounded off
function blob(A, n = A.length) {
  ctx.moveTo((A[n - 1].x + A[0].x) / 2, (A[n - 1].y + A[0].y) / 2);
  for (let i = 0; i < n; i++) { const p = A[i], q = A[(i + 1) % n]; ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2); }
  ctx.closePath();
}
// The shaded side of the limb round A, as a strip for tube()
const SA = new Float64Array(64), SB = new Float64Array(64);
function shade(A, W, col, n = A.length) {
  if (!eye.mid) return;
  let tx = A[n - 1].x - A[0].x, ty = A[n - 1].y - A[0].y;
  // (the side away from the lamps, the same one all the way along)
  const s = -ty * light.x - tx * light.y > 0 ? 1 : -1, z = Math.max(0.1, light.z);
  for (let i = 0; i < n; i++) {
    const u = A[i ? i - 1 : 0], v = A[i < n - 1 ? i + 1 : i], dx = v.x - u.x, dy = v.y - u.y, l = Math.hypot(dx, dy);
    if (l > 0.25) { tx = dx / l; ty = dy / l; }
    const k = (-ty * light.x - tx * light.y) * s, q = Math.sin(Math.max(-Math.PI / 2, Math.atan2(k, z) - Math.acos(Math.min(1, DIM / Math.hypot(k, z)))));
    if (s > 0) { SA[i] = -1; SB[i] = q; } else { SA[i] = -q; SB[i] = 1; }
  }
  ctx.beginPath();
  tube(A, W, SA, SB, n);
  fill(col);
}
// n points from a to b, the middle pushed out by `out` (both in model space)
const va = V3(), vb = V3(), vc = V3();
function bone(a, b, n, out, by) {
  const A = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    va.lerpVectors(a, b, t);
    if (out) va.addScaledVector(out, by * Math.sin(Math.PI * Math.min(1, t * 1.25)));
    A.push(P(va));
  }
  return A;
}

// ---------------- solids made of rings ----------------
// A ring: its middle c, its axes X, Y, Z, how far out it reaches along X and
// Z (a, b). see() finds the part of each that shows (its angle from X
// towards Z: within h of phi) and the part the lamps light (tL - hL to tL + hL,
// as an angle from phi)
const ringSet = (rows) => rows.map(([y, a, b, z = 0]) => ({ y, a0: a, b0: b, z0: z, a, b, c: V3(), X: V3(), Y: V3(), Z: V3(), phi: 0, h: 0, tL: 0, hL: 0 }));
function axes(r, q) { r.X.set(1, 0, 0).applyQuaternion(q); r.Y.set(0, 1, 0).applyQuaternion(q); r.Z.set(0, 0, 1).applyQuaternion(q); }
function see(G) {
  for (let i = 0; i < G.length; i++) {
    const r = G[i], u = G[i ? i - 1 : 0], v = G[i < G.length - 1 ? i + 1 : i];
    // (how fast it widens going up, for its size)
    const slope = (v.a - u.a) / (vb.subVectors(v.c, u.c).dot(r.Y) || 1e-3) / Math.max(1e-3, r.a);
    va.subVectors(eye.at, r.c);
    let x = va.dot(r.X) / r.a, z = va.dot(r.Z) / r.b;
    r.phi = Math.atan2(z, x);
    r.h = Math.acos(Math.max(-1, Math.min(1, slope * va.dot(r.Y) / (Math.hypot(x, z) || 1e-6))));
    x = light.v.dot(r.X) / r.a; z = light.v.dot(r.Z) / r.b;
    r.tL = wrap(Math.atan2(z, x) - r.phi);
    r.hL = Math.acos(Math.max(-1, Math.min(1, (slope * light.v.dot(r.Y) + DIM * Math.hypot(1 / r.a, slope)) / (Math.hypot(x, z) || 1e-6))));
  }
}
// the spot on ring r at angle al (out: metres off its surface)
function on(r, al, out = 0) {
  const x = (r.a + out) * Math.cos(al), z = (r.b + out) * Math.sin(al), { c, X, Z } = r;
  return pxyz(c.x + X.x * x + Z.x * z, c.y + X.y * x + Z.y * z, c.z + X.z * x + Z.z * z);
}
const shows = (r, al) => Math.abs(wrap(al - r.phi)) < r.h;
// the angle `off` round from al, or the edge of what shows nearest it (the
// near way round from al, so a band through al never flips to the far edge)
const edge = (r, al, off = 0) => r.phi + Math.max(-r.h, Math.min(r.h, wrap(al - r.phi) + off));
// Rounds an outline off over the crown, from its last point to b: half way to
// where the lines it comes up on (from the point before it, and from b0 to b) meet
function cap(A, b, b0, o) {
  const a = A[A.length - 1], a0 = A[A.length - 2], ux = a.x - a0.x, uy = a.y - a0.y, vx = b.x - b0.x, vy = b.y - b0.y;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(b.x - a.x, b.y - a.y) || 1, x = ux * vy - uy * vx, k = x ? ((b.x - a.x) * vy - (b.y - a.y) * vx) / x : 0;
  let nx = (b.y - a.y) / d, ny = -(b.x - a.x) / d;
  if (nx * (mx - o.x) + ny * (my - o.y) < 0) { nx = -nx; ny = -ny; }
  const h = Math.max(0.03 * d, Math.min(0.5 * d, (a.x + ux * k - mx) * nx + (a.y + uy * k - my) * ny));
  for (const e of [a, b]) { const p = pt(); p.x = (e.x + mx + nx * h) / 2; p.y = (e.y + my + ny * h) / 2; p.s = a.s; p.z = a.z; A.push(p); }
}
// adds the outline of rings i0 to i1, bulging at the bottom as the lowest does
function hull(G, i0 = 0, i1 = G.length - 1, out = 0) {
  const A = [];
  // (a ring seen all round, as the crown is from above, is inside the outline: it closes behind it)
  let top = i1, shut = false;
  for (let i = i0; i <= i1; i++) if (G[i].h > 3.1) { top = i - 1; shut = true; break; }
  for (let i = i0; i <= top; i++) A.push(on(G[i], G[i].phi - G[i].h, out));
  if (shut && top > i0) cap(A, on(G[top], G[top].phi + G[top].h, out), on(G[top - 1], G[top - 1].phi + G[top - 1].h, out), P(G[i0].c));
  else if (G[i1].a > 0.04) for (let k = 1; k < 4; k++) A.push(on(G[i1], G[i1].phi + G[i1].h * (k / 2 - 1), out));
  for (let i = top; i >= i0; i--) A.push(on(G[i], G[i].phi + G[i].h, out));
  for (let k = 3; k > 0; k--) A.push(on(G[i0], G[i0].phi + G[i0].h * (k / 2 - 1), out));
  blob(A);
}
// adds the shaded parts of rings i0 to i1, inside that outline
// (more: that much further round towards the light)
function dark(G, i0 = 0, i1 = G.length - 1, more = 0) {
  for (const s of [-1, 1]) {
    const to = (r) => Math.max(-r.h, Math.min(r.h, s * r.tL + r.hL - more));
    let any = 0;
    for (let i = i0; i <= i1; i++) any = Math.max(any, G[i].h - to(G[i]));
    if (any < 0.06) continue;
    const A = [], B = [];
    for (let i = i0; i <= i1; i++) A.push(on(G[i], G[i].phi + s * G[i].h));
    for (let i = i1; i >= i0; i--) B.push(on(G[i], G[i].phi + s * to(G[i])));
    if (s < 0) { line(B); trail(A); } else { line(A); trail(B); }
    ctx.closePath();
  }
}
// adds a band painted on rings i0 to i1, from lo(i) to hi(i) round from angle al, where it shows
function band(G, i0, i1, al, lo, hi, out = 0.004) {
  const A = [];
  for (let i = i0; i <= i1; i++) A.push(on(G[i], edge(G[i], al, lo(i)), out));
  for (let i = i1; i >= i0; i--) A.push(on(G[i], edge(G[i], al, hi(i)), out));
  ctx.moveTo(A[0].x, A[0].y);
  for (let i = 1; i < A.length; i++) ctx.lineTo(A[i].x, A[i].y);
  ctx.closePath();
}
// adds the part of ring r that shows, as a line
function hoop(r, out = 0.004, n = 8) {
  const A = [];
  for (let k = 0; k <= n; k++) A.push(on(r, r.phi + r.h * (2 * k / n - 1), out));
  line(A);
}
// one ring part way between two others
function between(o, a, b, t) {
  o.a = lerp(a.a, b.a, t); o.b = lerp(a.b, b.b, t); o.c.lerpVectors(a.c, b.c, t);
  o.X.copy(a.X); o.Y.copy(a.Y); o.Z.copy(a.Z);
  o.phi = a.phi + wrap(b.phi - a.phi) * t; o.h = lerp(a.h, b.h, t);
  return o;
}

// ---------------- shadows ----------------
// Where the lamp at L throws the limb through pts (model space, W its half
// width at each) on the ground: adds that strip
const lampAt = V3();
function shadow(pts, W, n = pts.length) {
  const A = [], B = [], L = lampAt;
  let ox = 0, oz = 0, area = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i], k = L.y / (L.y - Math.max(0, p.y)), x = L.x + (p.x - L.x) * k, z = L.z + (p.z - L.z) * k;
    const u = pts[i ? i - 1 : 0], v = pts[i < n - 1 ? i + 1 : i], ku = L.y / (L.y - Math.max(0, u.y)), kv = L.y / (L.y - Math.max(0, v.y));
    const dx = (v.x - L.x) * kv - (u.x - L.x) * ku, dz = (v.z - L.z) * kv - (u.z - L.z) * ku, l = Math.hypot(dx, dz);
    if (l > 1e-3) { ox = -dz / l; oz = dx / l; }
    const w = W[i] * k;
    A.push(pxyz(x + ox * w, 0, z + oz * w)); B.push(pxyz(x - ox * w, 0, z - oz * w));
  }
  B.reverse();
  for (let i = 0; i < 2 * n; i++) { const p = i < n ? A[i] : B[i - n], q = i + 1 < n ? A[i + 1] : B[(i + 1 - n) % n]; if (i < 2 * n - 1) area += p.x * q.y - q.x * p.y; }
  area += B[n - 1].x * A[0].y - A[0].x * B[n - 1].y;
  // (all wound the same way, so where they overlap stays filled)
  if (area < 0) { A.reverse(); B.reverse(); line(B); trail(A); } else { line(A); trail(B); }
  ctx.closePath();
}

// ---------------- far to near ----------------
const layers = [];
let nLayers = 0;
function layer(z, f, a) { const l = layers[nLayers] || (layers[nLayers] = {}); l.z = z; l.f = f; l.a = a; nLayers++; }
function paintLayers() {
  for (let i = 1; i < nLayers; i++) { const l = layers[i]; let k = i - 1; while (k >= 0 && layers[k].z < l.z) { layers[k + 1] = layers[k]; k--; } layers[k + 1] = l; }
  for (let i = 0; i < nLayers; i++) layers[i].f(layers[i].a);
  nLayers = 0;
}

// ---------------- the racket ----------------
const HOOP = { c: 0.49, a: 0.176, b: 0.136 };   // its middle from the hand (up the shaft), and how long and wide it is
const HEAD = [[-0.1, 0.017], [0.3, 0.017], [0.38, 0.1], [0.5, 0.136], [0.665, 0.05]], HW = new Float64Array(5);   // (its shape, for its shadow)
class Racket {
  constructor(glow, strings) { this.glow = glow; this.strings = strings; this.trail = []; this.h = V3(); this.X = V3(); this.Y = V3(); }
  // at: the hand; q: the turn (its shaft up Y, its strings facing Z)
  set(at, q) { this.h.copy(at); this.Y.set(0, 1, 0).applyQuaternion(q); this.X.set(1, 0, 0).applyQuaternion(q); }
  p(up, side = 0) { const { h, X, Y } = this; return pxyz(h.x + Y.x * up + X.x * side, h.y + Y.y * up + X.y * side, h.z + Y.z * up + X.z * side); }
  hoop() { const A = []; for (let k = 0; k < 16; k++) { const t = k / 16 * TAU; A.push(this.p(HOOP.c + HOOP.a * 1.035 * Math.cos(t), HOOP.b * 1.035 * Math.sin(t))); } return A; }
  draw() {
    const { c, a, b } = HOOP, butt = this.p(-0.1), hand = this.p(0), A = this.hoop(), fork = this.p(0.17), w = thick(hand, 0.034, 1.3);
    ctx.lineCap = 'round';
    // the strings
    ctx.beginPath(); blob(A); fill(this.strings);
    if (eye.fine) {
      ctx.beginPath();
      for (let k = -3; k <= 3; k++) {
        const u = k / 4, v = Math.sqrt(1 - u * u) * 0.97;
        let p = this.p(c - a * v, b * u), q = this.p(c + a * v, b * u);
        ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y);
        p = this.p(c + a * u, -b * v); q = this.p(c + a * u, b * v);
        ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y);
      }
      stroke(this.strings, Math.max(0.5, hand.s * 0.007));
    }
    // the handle
    ctx.beginPath(); ctx.moveTo(butt.x, butt.y); ctx.lineTo(fork.x, fork.y);
    stroke(INK, w + 2 * eye.ink); stroke('#2b2542', w);
    // the frame and its throat, in one lit tube
    const l = this.p(c - a * 0.82, -b * 0.56), r = this.p(c - a * 0.82, b * 0.56);
    ctx.beginPath(); blob(A);
    ctx.moveTo(l.x, l.y); ctx.lineTo(fork.x, fork.y); ctx.lineTo(r.x, r.y);
    const t = thick(hand, 0.024, 1.1);
    if (eye.fine) stroke(INK, t + 1.6 * eye.ink);
    neon(this.glow, t, 0.26);
  }
  cast() {
    const { h, X, Y } = this, S = this.shape || (this.shape = Array.from({ length: 5 }, () => V3()));
    HEAD.forEach(([up], i) => S[i].copy(h).addScaledVector(Y, up));
    // (side on to the lamp, the head's shadow is thin)
    va.subVectors(lampAt, h).normalize(); vb.crossVectors(X, Y);
    const flat = Math.max(0.2, Math.abs(va.dot(vb)));
    HEAD.forEach(([, w], i) => { HW[i] = i < 2 ? w : w * flat; });
    shadow(S, HW);
  }
  // The sweep of the head through the air: its last moments, brightest at
  // the racket and only when it's moving fast. root: the player on the court
  sweep(t, root) {
    const T = this.trail, last = T[0];
    if (last && (t < last.t || t - last.t > 0.1)) T.length = 0;
    if (!last || t > last.t) {
      const o = T.length > 9 ? T.pop() : { a: V3(), b: V3(), t: 0 };
      o.t = t;
      root.localToWorld(o.a.copy(this.h).addScaledVector(this.Y, HOOP.c - 0.1)); root.localToWorld(o.b.copy(this.h).addScaledVector(this.Y, HOOP.c + HOOP.a));
      T.unshift(o);
    }
    if (T.length < 3 || !eye.mid) return;
    const v = T[0].b.distanceTo(T[2].b) / Math.max(1e-3, T[0].t - T[2].t), k = clamp01((v - 7) / 12);
    if (k <= 0) return;
    const A = ctx.globalAlpha;
    for (const age of [0.13, 0.08, 0.04]) {
      const O = [], I = [];
      for (let i = 0; i < T.length; i++) {
        const g = clamp01(1 - (t - T[i].t) / age);
        O.push(P(root.worldToLocal(va.copy(T[i].b)))); I.push(P(root.worldToLocal(vb.lerpVectors(T[i].b, T[i].a, g))));
        if (g <= 0) break;
      }
      if (O.length < 2) continue;
      ctx.beginPath(); line(O); trail(I.reverse()); ctx.closePath();
      ctx.globalAlpha = A * k * 0.2; fill(this.glow);
    }
    ctx.globalAlpha = A;
  }
}

// ---------------- a player on the court ----------------
const STILL = { g: { ball: null, phase: '' }, p: { moving: false, v: 0, dirX: 0, dirY: 0, side: 0, fwd: -1, ch: { speed: 5, overheadZ: 2.4 } } };
class Person {
  constructor(id) {
    this.id = id; this.colors = CT.CHARACTERS[id].colors;
    this.root = new Group(); this.root.scale.set(CT.R2D.SPRITE_SCALE, CT.R2D.SPRITE_SCALE, CT.R2D.SPRITE_SCALE);
    this.t = null; this.dt = 0; this.was = V3(); this.vel = V3(); this.acc = V3();
  }
  // on to this frame. pose: render.js playerPose; g, p: the match and the player
  step(pose, g, p) {
    const { root } = this, f = p.fwd || 1, dt = this.t == null ? 0 : pose.t - this.t;
    this.t = pose.t; this.dt = dt > 0 && dt < 0.1 ? dt : 0;
    root.position.set(p.x || 0, 0, -(p.y || 0)); root.rotation.y = f > 0 ? Math.PI : 0;
    root.updateMatrixWorld();
    // (turned round chasing a lob, the rig turns the root itself: its swing is seen that way round too)
    const lobT = this.rig && this.rig.mo ? this.rig.mo.lobT || 0 : 0;
    // how hard he's being thrown about (in model space, m/s2), for all that swings
    if (this.dt) {
      va.subVectors(root.position, this.was).divideScalar(this.dt * root.scale.x).applyAxisAngle(UP, -root.rotation.y - lobT);
      this.acc.subVectors(va, this.vel).divideScalar(this.dt);
      if (this.acc.lengthSq() > 450 * 450) this.acc.set(0, 0, 0);   // (put somewhere else)
      this.vel.copy(va);
    }
    this.was.copy(root.position);
    this.move(pose, { g, p });
  }
  // under: draws what lies on the ground at their feet, over their shadow
  draw(to, under) {
    ctx = to;
    if (light.shadows.length && eye.mid) this.shadows();
    if (under) under();
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    this.paint();
    ctx.restore();
  }
  // the shadow each strong lamp throws, fading as it runs out along the court
  shadows() {
    const { root } = this, o = pxyz(0, 0, 0);
    for (const l of light.shadows) {
      root.worldToLocal(lampAt.set(l.x, LAMP_H, -l.y));
      const k = lampAt.y / (lampAt.y - 1.75) - 1, tip = pxyz(-lampAt.x * k, 0, -lampAt.z * k);
      const g = ctx.createRadialGradient(o.x, o.y, 0, o.x, o.y, Math.max(8, Math.hypot(tip.x - o.x, tip.y - o.y)));
      const a = Math.min(0.5, l.i * 1.15);
      g.addColorStop(0, `rgba(4,2,16,${a.toFixed(3)})`); g.addColorStop(0.45, `rgba(4,2,16,${(a * 0.6).toFixed(3)})`); g.addColorStop(1, 'rgba(4,2,16,0)');
      ctx.beginPath(); this.cast(); this.racket.cast(); fill(g);
    }
  }
}

// ---------------- the Philosopher ----------------
const SKIN = '#dba07a', SKIN_DARK = '#a5654e', CLOTH = '#f0ebfd', CLOTH_MID = '#cbc0ee', CLOTH_DARK = '#9b8ed0', CLOTH_IN = '#5d5196';
const HAIR = '#c9cee2', HAIR_DARK = '#868db2', HAIR_LIGHT = '#f4f6ff', LEATHER = '#6b4326', STEEL = '#8fa6d8';
// his trunk from the hips up: [height, half width, half depth, how far forward]
const TRUNK = [[-0.03, 0.150, 0.115], [0.06, 0.142, 0.108], [0.15, 0.134, 0.1], [0.19, 0.138, 0.1], [0.27, 0.155, 0.112, 0.005], [0.36, 0.174, 0.124, 0.012], [0.44, 0.182, 0.122, 0.012], [0.505, 0.172, 0.1, 0.004], [0.55, 0.128, 0.078, -0.002], [0.58, 0.07, 0.058, 0]];
const BELT = [2, 3], SASH = [2, 9];
// his head from its middle: hair (with the skull inside it), then the face's own rings
const MANE = [[-0.215, 0.105, 0.06, -0.075], [-0.15, 0.125, 0.09, -0.05], [-0.07, 0.127, 0.115, -0.025], [0.01, 0.122, 0.122, -0.012], [0.07, 0.115, 0.12, -0.008], [0.11, 0.096, 0.102, -0.008], [0.14, 0.06, 0.066, -0.008], [0.155, 0.004, 0.004, -0.008]];
const FACE = [[-0.19, 0.02, 0.02, 0.075], [-0.15, 0.05, 0.05, 0.055], [-0.1, 0.075, 0.08, 0.03], [-0.045, 0.092, 0.1, 0.012], [0.005, 0.097, 0.107, 0.008], [0.05, 0.099, 0.109, 0.004], [0.085, 0.09, 0.1, 0]];
const BEARD = [[-1.0, 0], [-0.75, -0.012], [-0.55, 0.004], [-0.1, 0.018], [0.1, 0.006], [0.75, -0.012], [1.0, 0]];
const HEM = 20, HEM_LEN = 0.375, FWD = Math.PI / 2;   // (straight ahead, as an angle on a ring)
const calf = [0.052, 0.06, 0.054, 0.04, 0.032], thighW = [0.082, 0.08, 0.072, 0.062, 0.055], upperW = [0.05, 0.052, 0.046, 0.038], foreW = [0.038, 0.043, 0.035, 0.026], guardW = [0.048, 0.041, 0.034];

class Philosopher extends Person {
  constructor() {
    super('philosopher');
    this.rig = new PhilosopherRig(this.root);
    this.trunk = ringSet(TRUNK); this.mane = ringSet(MANE); this.face = ringSet(FACE);
    this.racket = new Racket(this.colors.glow, 'rgba(255,205,96,0.2)');
    this.hq = new Quaternion(); this.sq = new Quaternion(); this.pq = new Quaternion(); this.mq = new Quaternion();
    this.head = V3(); this.neck = V3();
    this.hem = Array.from({ length: HEM }, (_, i) => ({ al: i / HEM * TAU, x: 0.3, v: 0, top: V3(), hip: V3(), low: V3(), at: null, up: null, mid: null }));
    this.lag = V3(); this.lagV = V3(); this.yaw = 0;
    this.ties = [0, 1].map(() => Array.from({ length: 5 }, () => ({ p: V3(), o: V3() })));
    this.tied = false;
    this.belt = ringSet([[0, 1, 1]])[0];
  }
  move(pose, info) {
    const { rig, dt, hq, sq, pq, mq } = this, M = this.M = rig.step(pose, info), { body } = rig, o = body.position;
    // the pelvis turns with the hips, the chest with the shoulders, the waist between
    pq.setFromEuler({ x: body.rotation.x * 0.5, y: M.hipYaw, z: body.rotation.z * 0.5 });
    hq.copy(body.quaternion).multiply(QT.setFromAxisAngle(UP, rig.head));
    // the head on its neck
    this.neck.set(0, 0.57, 0).applyQuaternion(body.quaternion).add(o);
    this.head.set(0, 0.2, 0.03).applyQuaternion(QT.slerpQuaternions(body.quaternion, hq, 0.5)).add(this.neck);
    if (dt) {
      // what hangs swings back when he sets off, and on when he stops
      this.lagV.addScaledVector(this.acc, -0.2 * dt).addScaledVector(this.lag, -240 * dt).multiplyScalar(Math.exp(-9 * dt));
      this.lag.addScaledVector(this.lagV, dt);
      const l = this.lag.length(); if (l > 0.09) this.lag.multiplyScalar(0.09 / l);
      mq.slerp(hq, 1 - Math.exp(-10 * dt));
    } else mq.copy(hq);
    const spin = dt ? Math.min(8, Math.abs(M.hipYaw - this.yaw) / dt) : 0;
    this.yaw = M.hipYaw;
    this.trunk.forEach((r) => {
      const t = smooth(clamp01((r.y - 0.02) / 0.3));
      sq.slerpQuaternions(pq, body.quaternion, t);
      axes(r, sq);
      r.c.set(0, r.y, r.z0).applyQuaternion(sq).add(o);
    });
    // the skirt: each of its folds hangs on its own spring, pushed out by
    // the thighs, dragged by the air he runs through, flung out by a turn
    const k = QI.copy(pq).invert(), push = [0, 1].map((i) => vc2[i].subVectors(rig.legs[i].knee, rig.legs[i].hip).normalize().applyQuaternion(k)), wind = va.copy(this.vel).applyQuaternion(k);
    const base = this.trunk[2], fall = dt ? this.airV(M.air, dt) : 0;
    this.hem.forEach((f, i) => {
      const ox = Math.cos(f.al), oz = Math.sin(f.al);
      let want = 0.13 + 0.05 * Math.abs(ox);
      push.forEach((d, j) => {
        const side = j ? 1 : -1, near = clamp01(0.55 + 0.9 * side * ox), a = Math.atan2(d.x * ox + d.z * oz, -d.y);
        want = Math.max(want, 0.12 + a * near * 0.8);
      });
      want += -0.035 * (wind.x * ox + wind.z * oz) + Math.min(5, spin) * 0.03 - Math.max(-0.4, Math.min(0.5, fall * 0.16)) + 0.05 * this.M.spd * Math.sin(f.al * 3 + pose.t * 11);
      want = Math.max(0.03, Math.min(1.25, want));
      if (dt) { f.v += ((want - f.x) * 210 - f.v * 15) * dt; f.x += f.v * dt; } else { f.x = want; f.v = 0; }
      const fold = i % 2 ? 0.014 : -0.006, s = Math.sin(f.x), c = Math.cos(f.x);
      f.top.set(ox * base.a0 * 1.03, base.y, oz * base.b0 * 1.03).applyQuaternion(pq).add(o);
      // (over the hip first, then down)
      f.hip.set(ox * (base.a0 + 0.034 + fold * 0.4 + 0.17 * s), base.y - 0.17 * c - 0.01, oz * (base.b0 + 0.04 + fold * 0.4 + 0.17 * s)).applyQuaternion(pq).add(o);
      f.low.set(ox * (base.a0 + fold + HEM_LEN * s), base.y - HEM_LEN * c, oz * (base.b0 + 0.02 + fold + HEM_LEN * s)).applyQuaternion(pq).add(o);
    });
    this.mane.forEach((r) => {
      const t = clamp01((0.05 - r.y) / 0.26);
      sq.slerpQuaternions(hq, mq, t); axes(r, sq);
      r.c.set(0, r.y, r.z0).applyQuaternion(sq).add(this.head).addScaledVector(this.lag, t * t);
    });
    this.face.forEach((r) => { axes(r, hq); r.c.set(0, r.y, r.z0).applyQuaternion(hq).add(this.head); });
    this.racket.set(rig.arms[0].hand, M.q);
    this.fly();
  }
  airV(air, dt) { const v = (air - (this.air || 0)) / dt; this.air = air; return Math.max(-4, Math.min(4, v)); }
  // the ends of his headband, streaming behind
  fly() {
    const { root, hq, ties, dt } = this;
    ties.forEach((T, j) => {
      root.localToWorld(va.set(j ? 0.03 : -0.03, 0.045, -0.13).applyQuaternion(hq).add(this.head));
      if (!this.tied || T[0].p.distanceTo(va) > 0.6) T.forEach((n, i) => { n.p.copy(va).addScaledVector(UP, -0.055 * i); n.o.copy(n.p); });
      T[0].p.copy(va);
      if (!dt) return;
      const back = vb.set(j ? 0.02 : -0.02, 0, -0.035).applyQuaternion(hq).applyAxisAngle(UP, root.rotation.y);
      for (let i = 1; i < T.length; i++) {
        const { p, o } = T[i];
        vc.subVectors(p, o).multiplyScalar(Math.exp(-5 * dt)); o.copy(p); p.add(vc);
        p.y -= 7 * dt * dt;
        p.addScaledVector(back, dt * 3); p.y += Math.sin(this.t * 8 + i * 1.3 + j * 2) * 0.05 * dt;
      }
      for (let n = 0; n < 3; n++) for (let i = 1; i < T.length; i++) {
        const a = T[i - 1].p, b = T[i].p; vc.subVectors(b, a);
        const l = vc.length() || 1e-3; b.copy(a).addScaledVector(vc, 0.06 / l);
      }
    });
    this.tied = true;
  }

  paint() {
    const { rig, trunk, hem } = this, { legs, arms } = rig;
    see(trunk); see(this.mane); see(this.face);
    for (const f of hem) { f.up = P(f.top); f.mid = P(f.hip); f.at = P(f.low); }
    const mid = P(trunk[5].c).z, head = P(this.head).z;
    layer(mid + 2, this.skirtIn);
    legs.forEach((l, i) => layer(mid + 1.2 + (P(l.foot).z - mid) * 0.1, this.leg, i));
    layer(mid + 0.6, this.skirt);
    layer(mid, this.chest);
    layer(mid - 1, this.headUp);
    // each arm behind the trunk, between it and the head, or in front of all
    const place = (z, b) => (z > mid ? mid + 3 + b : z > head ? mid - 0.5 + b * 0.1 : mid - 2 + b);
    arms.forEach((r, i) => {
      const z = (P(r.elbow).z + P(r.hand).z) / 2, q = place(z, 0);
      layer(q, this.arm, i);
      if (!i) {
        const hoop = this.racket.p(HOOP.c).z, w = place(hoop, 0.01);
        layer(hoop > P(r.hand).z ? Math.max(w, q + 0.01) : Math.min(w, q - 0.01), this.swing);
        layer(q - 0.02, this.fist);
      }
    });
    paintLayers();
  }
  cast() {
    const { legs, arms } = this.rig, G = this.trunk;
    for (const l of legs) shadow([l.hip, l.knee, l.foot], [0.08, 0.06, 0.045]);
    for (const r of arms) shadow([r.shoulder, r.elbow, r.hand], [0.05, 0.045, 0.035]);
    // (the skirt: from the belt to the middle of its hem)
    va.set(0, 0, 0); for (const f of this.hem) va.addScaledVector(f.low, 1 / HEM);
    shadow([va, G[2].c, G[5].c, G[7].c, this.head, this.mane[6].c], [0.27, 0.13, 0.17, 0.1, 0.12, 0.08]);
  }
  // (the layers, called with the player as `this`)
  skirtIn = () => {
    ctx.beginPath(); this.panels(-1);
    paint(CLOTH_IN);
    this.hemline(-1, 0.55);
  };
  // the folds that face the eye (1), or the inside of those that don't (-1)
  facing(i, s) { const a = this.hem[i], b = this.hem[(i + 1) % HEM]; return ((b.up.x - a.up.x) * (a.at.y - a.up.y) - (b.up.y - a.up.y) * (a.at.x - a.up.x) + (b.at.x - a.at.x) * (b.at.y - b.up.y) - (b.at.y - a.at.y) * (b.at.x - b.up.x)) * s < 0; }
  panels(s, only) {
    for (let i = 0; i < HEM; i++) {
      if (!this.facing(i, s) || (only && !only(i))) continue;
      const a = this.hem[i], b = this.hem[(i + 1) % HEM];
      const [u, v] = s > 0 ? [a, b] : [b, a];
      ctx.moveTo(u.up.x, u.up.y); ctx.quadraticCurveTo(u.mid.x, u.mid.y, u.at.x, u.at.y);
      ctx.lineTo(v.at.x, v.at.y); ctx.quadraticCurveTo(v.mid.x, v.mid.y, v.up.x, v.up.y);
      ctx.closePath();
    }
  }
  hemline(s, alpha) {
    ctx.beginPath();
    for (let i = 0; i < HEM; i++) if (this.facing(i, s)) { const a = this.hem[i].at, b = this.hem[(i + 1) % HEM].at; ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    ctx.globalAlpha = alpha; neon(this.colors.glow, thick(this.hem[0].at, 0.017, 0.9), 0.2); ctx.globalAlpha = 1;
  }
  skirt = () => {
    ctx.beginPath(); this.panels(1); paint(CLOTH);
    if (eye.mid) {
      // how each fold catches the light
      const tone = (i) => {
        const a = this.hem[i], b = this.hem[(i + 1) % HEM];
        va.subVectors(b.low, a.low); vb.subVectors(a.top, a.low);
        vc.crossVectors(va, vb).normalize();
        const n = -vc.dot(light.v) + (i % 2 ? 0.2 : -0.16);
        return n > 0.52 ? 0 : n > 0.2 ? 1 : 2;
      };
      const T = this.tones || (this.tones = new Int8Array(HEM));
      for (let i = 0; i < HEM; i++) T[i] = tone(i);
      ctx.beginPath(); this.panels(1, (i) => T[i] === 1); fill(CLOTH_MID);
      ctx.beginPath(); this.panels(1, (i) => T[i] === 2); fill(CLOTH_DARK);
      // and the pleats between those in full light
      if (eye.fine) {
        ctx.beginPath();
        for (let i = 0; i < HEM; i++) {
          const j = (i + HEM - 1) % HEM, f = this.hem[i];
          if (T[i] || T[j] || !this.facing(i, 1) || !this.facing(j, 1)) continue;
          const k = i % 2 ? 0.25 : 0.5;
          ctx.moveTo(lerp(f.mid.x, f.up.x, k), lerp(f.mid.y, f.up.y, k)); ctx.quadraticCurveTo(f.mid.x, f.mid.y, f.at.x, f.at.y);
        }
        stroke(CLOTH_MID, thick(this.hem[0].at, 0.014, 0.6));
      }
    }
    this.hemline(1, 1);
  };
  leg = (i) => {
    const l = this.rig.legs[i], back = vc2[0].copy(l.hint).normalize();
    const T = bone(l.hip, l.knee, 5, back, 0.012), S = bone(l.knee, l.foot, 5, back, -0.018), F = this.foot(l, 0.018);
    // the sandal: its sole, the foot on it, and the straps up the ankle
    ctx.beginPath(); tube(this.foot(l, 0), soleW); paint(LEATHER);
    ctx.beginPath(); tube(T, thighW); tube(S, calf); tube(F, footW);
    paint(SKIN);
    shade(T, thighW, SKIN_DARK); shade(S, calf, SKIN_DARK);
    if (eye.mid) {
      ctx.beginPath();
      for (const [a, b] of [[3, 0.35], [3, 0.8]]) { const p = S[a], q = S[4], x = lerp(p.x, q.x, b), y = lerp(p.y, q.y, b), s = p.s * 0.042, n = Math.hypot(q.x - p.x, q.y - p.y) || 1, nx = -(q.y - p.y) / n, ny = (q.x - p.x) / n; ctx.moveTo(x + nx * s, y + ny * s); ctx.lineTo(x - nx * s, y - ny * s); }
      ctx.moveTo(F[1].x, F[1].y - F[1].s * 0.035); ctx.lineTo(F[2].x, F[2].y + F[2].s * 0.03);
      stroke(LEATHER, thick(S[4], 0.017, 0.9));
    }
    // the greave: a plate on the shin when it faces us, its two lit straps from behind
    va.subVectors(eye.at, l.knee).normalize();
    const face = va.dot(back);
    if (face > -0.1) {
      const G = bone(vb.lerpVectors(l.knee, l.foot, 0.06), vc.lerpVectors(l.knee, l.foot, 0.8), 4, null, 0).map((p) => p), off = Math.max(0, 1 - face) * 0.5;
      const side = this.across(S, back);
      for (let k = 0; k < 4; k++) { GA[k] = side * off - 0.62 * Math.max(0.35, face); GB[k] = side * off + 0.62 * Math.max(0.35, face); }
      ctx.beginPath(); tube(G, greaveW, GA, GB); fill(STEEL);
      ctx.beginPath(); line(G.map((p, k) => { const q = pt(); q.s = p.s; q.x = p.x + this.nx * side * off * greaveW[k] * p.s; q.y = p.y + this.ny * side * off * greaveW[k] * p.s; return q; }));
      neon(this.colors.accent, thick(G[1], 0.02, 0.7));
    } else {
      ctx.beginPath();
      for (const t of [0.3, 0.62]) { const k = t * 4, a = S[Math.floor(k)], b = S[Math.ceil(k)], x = lerp(a.x, b.x, k % 1), y = lerp(a.y, b.y, k % 1), w = lerp(calf[Math.floor(k)], calf[Math.ceil(k)], k % 1) * a.s; this.across(S, back); ctx.moveTo(x + this.nx * w, y + this.ny * w); ctx.lineTo(x - this.nx * w, y - this.ny * w); }
      neon(this.colors.accent, thick(S[2], 0.02, 0.7));
    }
  };
  // the limb's own sideways on the screen (nx, ny), and which side of it v points to
  across(A, v) {
    const a = A[0], b = A[A.length - 1], n = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    this.nx = -(b.y - a.y) / n; this.ny = (b.x - a.x) / n;
    const m = eye.m, x = m[0] * v.x + m[1] * v.y + m[2] * v.z, y = -(m[4] * v.x + m[5] * v.y + m[6] * v.z);
    return x * this.nx + y * this.ny > 0 ? 1 : -1;
  }
  foot(l, up) {
    const { M } = this, ahead = (l.foot.x - l.hip.x) * Math.sin(M.hipYaw) + (l.foot.z - l.hip.z) * Math.cos(M.hipYaw);
    const tip = Math.min(1.1, Math.max(0, l.lift) * 4) * Math.max(-0.35, Math.min(1, 0.25 - ahead * 3)), c = Math.cos(tip), s = Math.sin(tip), sy = Math.sin(l.yaw), cy = Math.cos(l.yaw);
    return SOLE.map(([z, y]) => { y += up; const f = z * c + y * s, u = y * c - z * s; return pxyz(l.foot.x + sy * f, l.foot.y + u, l.foot.z + cy * f); });
  }
  chest = () => {
    const G = this.trunk, c = this.colors, B = this.belt;
    ctx.beginPath(); hull(G, 2); paint(CLOTH);
    if (eye.mid) { ctx.beginPath(); dark(G, 2, 8); fill(CLOTH_MID); }
    // folds drawn in from the belt
    if (eye.fine) {
      ctx.beginPath();
      for (const al of [-2.7, -2.1, -1.2, -0.6, 0.5, 1.1, 1.9, 2.6]) {
        if (!shows(G[3], al) || !shows(G[6], al)) continue;
        const a = on(G[3], al, 0.002), b = on(G[5], al + 0.12, 0.002); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo((a.x + b.x) / 2 + a.s * 0.01, (a.y + b.y) / 2, b.x, b.y);
      }
      stroke(CLOTH_DARK, thick(P(G[4].c), 0.011, 0.6));
    }
    // the gold sash: over his left shoulder, front and back, to his right hip
    for (const s of [1, -1]) {
      const x = (i, w) => { const r = G[i], t = (i - SASH[0]) / (SASH[1] - SASH[0]), at = lerp(-0.078, 0.085, t) + w * lerp(0.04, 0.036, t); return s * (Math.acos(Math.max(-1, Math.min(1, at / r.a0))) - FWD); };
      if (!shows(G[5], s * FWD) && !shows(G[7], s * 1.1) && !shows(G[4], s * 2.2)) continue;
      ctx.beginPath(); band(G, SASH[0], SASH[1], s * FWD, (i) => x(i, -1), (i) => x(i, 1), 0.006);
      if (eye.fine) stroke(INK, eye.ink); 
      fill('#e79a1e');
      ctx.beginPath(); band(G, SASH[0], SASH[1], s * FWD, (i) => x(i, -0.15), (i) => x(i, 1), 0.007); fill(c.glow);
    }
    // the belt, lit
    ctx.beginPath(); hoop(between(B, G[BELT[0]], G[BELT[1]], 0.5), 0.008);
    const w = thick(P(B.c), 0.03, 1.2);
    if (eye.fine) stroke(INK, w + 1.4 * eye.ink);
    neon(c.accent, w);
    // light off the lamps, down the edge of him
    if (eye.fine) this.rim(G, 4, 8);
  };
  // the lamps' colours, catching each side of a solid
  rim(G, i0, i1, w = 0.012) {
    for (const s of [-1, 1]) {
      const A = [];
      for (let i = i0; i <= i1; i++) A.push(on(G[i], G[i].phi + s * G[i].h * 0.93, -0.004));
      ctx.beginPath(); line(A);
      ctx.globalAlpha = 0.75; stroke(A[0].x < P(G[i0].c).x ? light.left : light.right, thick(A[0], w, 0.6)); ctx.globalAlpha = 1;
    }
  }
  headUp = () => {
    const { mane, colors: c } = this, nk = this.neck;
    // (which way he's looking, from the eye: 1 at us, -1 away)
    const at = va.subVectors(eye.at, this.head).normalize().dot(this.face[4].Z);
    const N = [P(vb.lerpVectors(nk, this.head, -0.12)), P(vb.lerpVectors(nk, this.head, 0.5))];
    ctx.beginPath(); tube(N, neckW); fill(SKIN_DARK);
    this.ribbons();
    if (at <= -0.3) this.looks();
    // the hair: a mass, its shaded side, then locks
    ctx.beginPath(); hull(mane, 1, 7); this.locks(); paint(HAIR);
    if (eye.mid) { ctx.beginPath(); dark(mane, 1, 6); fill(HAIR_DARK); }
    if (eye.fine) {
      for (const [col, off, w] of [[HAIR_DARK, 0, 0.011], [HAIR_LIGHT, 0.16, 0.008]]) {
        ctx.beginPath();
        for (let k = 0; k < 14; k++) {
          const al = k / 14 * TAU + off;
          if (at > -0.2 && Math.abs(wrap(al - FWD)) < 1) continue;
          const L = [];
          for (let i = 5; i >= 0; i--) if (shows(mane[i], al)) L.push(on(mane[i], al + 0.06 * Math.sin(i * 1.7 + k), 0.001));
          if (L.length > 2) line(L);
        }
        stroke(col, thick(P(this.head), w, 0.5));
      }
    }
    if (at > -0.3) { this.looks(); this.curtains(); }
    // the headband, lit, and the laurel over it
    const B = this.belt;
    ctx.beginPath(); hoop(between(B, mane[4], mane[5], 0.15), 0.006);
    neon(c.accent, thick(P(this.head), 0.022, 0.8));
    between(B, mane[5], mane[6], 0.1);
    ctx.beginPath();
    if (eye.mid) {
      const n = eye.fine ? 18 : 10;
      for (let k = 0; k < n; k++) {
        const al = (k + 0.5) / n * TAU;
        if (Math.abs(wrap(al - B.phi)) > B.h * 0.86) continue;
        const d = Math.sin(al - FWD) > 0 ? 1 : -1, a = on(B, al, 0.008), b = on(B, al - d * 0.34, 0.016), u = a.s * 0.017;
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        ctx.moveTo(a.x, a.y + u * 0.3); ctx.quadraticCurveTo(mx, my - u * 1.9, b.x, b.y - u * 0.7); ctx.quadraticCurveTo(mx, my + u * 1.3, a.x, a.y + u * 0.3);
      }
      if (eye.fine) stroke('#8a5a10', 1);
      fill(c.glow);
    } else { hoop(B, 0.015); stroke(c.glow, thick(P(this.head), 0.03, 1)); }
  };
  // his face, as much of it as is turned to us: skin, beard, eyes, nose
  looks() {
    const G = this.face, c = this.colors;
    const hi = (i) => (i > 3 ? 1.12 : 1.25), lo = (i) => -hi(i);
    ctx.beginPath(); band(G, 2, 6, FWD, lo, hi, 0.012); fill(SKIN);
    if (eye.mid) {
      // (where the light stops, round from his nose)
      const dk = G[4].tL >= 0, T = (i) => Math.max(lo(i), Math.min(hi(i), wrap(G[i].phi - FWD) + (dk ? G[i].tL - G[i].hL : G[i].tL + G[i].hL)));
      ctx.beginPath(); band(G, 3, 6, FWD, dk ? lo : T, dk ? T : hi, 0.012); fill(SKIN_DARK);
    }
    const beard = [];
    for (let i = 4; i >= 1; i--) beard.push(on(G[i], edge(G[i], FWD, -(i > 3 ? 1.1 : i > 2 ? 1.22 : 1.3)), 0.016));
    // (its end, in locks)
    BEARD.forEach(([al, y], k) => { const q = on(G[k % 2 ? 0 : 1], edge(G[k % 2 ? 0 : 1], FWD, al), k % 2 ? 0.03 : 0.012); q.y += y * q.s; beard.push(q); });
    for (let i = 1; i <= 4; i++) beard.push(on(G[i], edge(G[i], FWD, (i > 3 ? 1.1 : i > 2 ? 1.22 : 1.3)), 0.016));
    // (up his cheeks, and down round his mouth)
    for (const [al, i, y] of [[0.86, 3, 0], [0.42, 3, -0.012], [0, 3, -0.026], [-0.42, 3, -0.012], [-0.86, 3, 0]]) { const q = on(G[i], edge(G[i], FWD, al), 0.014); q.y += y * q.s; beard.push(q); }
    ctx.beginPath(); ctx.moveTo(beard[0].x, beard[0].y);
    for (let i = 1; i < beard.length; i++) ctx.lineTo(beard[i].x, beard[i].y);
    ctx.closePath();
    if (eye.fine) stroke(INK, eye.ink * 0.8);
    fill(HAIR);
    if (eye.fine) {
      for (const [col, off] of [[HAIR_DARK, 0], [HAIR_LIGHT, 0.17]]) {
        ctx.beginPath();
        for (let k = -3; k <= 3; k++) {
          const al = k * 0.34 + off;
          if (!shows(G[2], FWD + al) || !shows(G[1], FWD + al * 0.9)) continue;
          line([on(G[2], FWD + al, 0.016), on(G[1], FWD + al * 0.9, 0.016), on(G[0], FWD + al * 0.7, 0.022)]);
        }
        stroke(col, thick(P(this.head), 0.009, 0.5));
      }
    }
    if (eye.mid) {
      const e = (al, i = 4, out = 0.012) => (Math.abs(wrap(FWD + al - G[i].phi)) < G[i].h * 0.96 ? on(G[i], FWD + al, out) : null);
      const nose = [e(0, 5, 0.012), on(G[4], FWD, 0.034), e(0.12, 4, 0.012)];
      ctx.beginPath();
      if (nose[0] && nose[2]) { line(nose); stroke(SKIN_DARK, thick(nose[1], 0.014, 0.6)); }
      // his moustache, and his mouth under it
      const m = [e(-0.62, 2, 0.02), e(-0.3, 3, 0.022), e(0, 3, 0.026), e(0.3, 3, 0.022), e(0.62, 2, 0.02)];
      if (eye.fine && m[1] && m[2] && m[3]) {
        const u = m[2].s, A = m.filter(Boolean);
        ctx.beginPath(); ctx.moveTo(m[1].x, m[1].y + u * 0.036); ctx.quadraticCurveTo(m[2].x, m[2].y + u * 0.054, m[3].x, m[3].y + u * 0.036); stroke('#7a4038', thick(m[2], 0.016, 0.7));
        ctx.beginPath(); ctx.moveTo(A[0].x, A[0].y - (A[0] === m[0] ? u * 0.01 : 0)); ctx.quadraticCurveTo(m[1].x, m[1].y - u * 0.012, m[2].x, m[2].y - u * 0.006);
        const z = A[A.length - 1]; ctx.quadraticCurveTo(m[3].x, m[3].y - u * 0.012, z.x, z.y); stroke(HAIR_DARK, thick(m[2], 0.032, 1)); stroke(HAIR_LIGHT, thick(m[2], 0.02, 0.7));
      }
      for (const s of [-1, 1]) {
        const p = e(s * 0.4), q = e(s * 0.22, 5, 0.014), r = e(s * 0.62, 5, 0.012);
        if (!p) continue;
        const w = 0.026 * p.s * Math.max(0.35, Math.cos(wrap(FWD + s * 0.4 - G[4].phi))), h = Math.max(0.6, 0.015 * p.s * this.rig.blink);
        p.y -= p.s * 0.012;
        ctx.beginPath(); ctx.ellipse(p.x, p.y, Math.max(0.7, w), h, 0, 0, TAU);
        fill(s < 0 ? c.accent : '#1c1230');   // (his right eye is the cyber one)
        if (s < 0 && eye.fine) { ctx.globalAlpha = 0.22; ctx.beginPath(); dot(p, w * 1.6); fill(c.accent); ctx.globalAlpha = 1; }
        if (q && r) { q.y -= q.s * 0.002; r.y += r.s * 0.004; ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(r.x, r.y); stroke(HAIR_DARK, thick(q, 0.02, 0.8)); }
      }
    }
  }
  // the hair either side of his face, parted in the middle
  curtains() {
    const G = this.mane, IN = [1.0, 0.98, 1.0, 1.02, 0.9, 0.2];
    for (const s of [-1, 1]) {
      if (!shows(G[3], FWD + s * 1.15) && !shows(G[2], FWD + s * 1.6)) continue;
      const lo = (i) => FWD + s * IN[i], A = [];
      for (let i = 5; i >= 1; i--) A.push(on(G[i], edge(G[i], FWD, s * IN[i]), 0.01));
      const tip = on(G[0], edge(G[0], FWD, s * 1.35), 0.02), B = [];
      for (let i = 1; i <= 5; i++) B.push(on(G[i], edge(G[i], FWD, s * 2.3), 0.004));
      ctx.beginPath(); line(A); ctx.lineTo(tip.x, tip.y); trail(B); ctx.closePath();
      const dim = eye.mid && light.v.dot(va.copy(G[3].X).multiplyScalar(-s * Math.sin(1.4)).addScaledVector(G[3].Z, Math.cos(1.4))) < DIM * 0.6;
      fill(dim ? HAIR_DARK : HAIR);
      if (!eye.mid) continue;
      ctx.beginPath(); line(A); ctx.lineTo(tip.x, tip.y); stroke(INK, eye.ink * 0.8);
      if (!eye.fine) continue;
      for (const [col, o] of [[dim ? HAIR : HAIR_DARK, 0.28], [HAIR_LIGHT, 0.5]]) {
        const L = [];
        for (let i = 5; i >= 1; i--) if (shows(G[i], lo(i) + s * o)) L.push(on(G[i], lo(i) + s * o * (i > 4 ? 1.6 : 1), 0.012));
        if (L.length > 2) { ctx.beginPath(); line(L); stroke(col, thick(A[0], 0.01, 0.5)); }
      }
    }
  }
  // the ends of his hair, below the mass of it
  locks() {
    const r = this.mane[1], q = this.mane[0], n = 5;
    for (let k = 0; k < n; k++) {
      const u = (k + 0.5) / n * 2 - 1, w = r.h / n * 1.25, a = on(r, r.phi + r.h * u - w), b = on(q, q.phi + q.h * u * 0.9, 0.012), d = on(r, r.phi + r.h * u + w);
      ctx.moveTo(d.x, d.y); ctx.quadraticCurveTo(d.x, (d.y + b.y) / 2, b.x, b.y); ctx.quadraticCurveTo(a.x, (a.y + b.y) / 2, a.x, a.y); ctx.closePath();
    }
  }
  ribbons() {
    ctx.beginPath();
    for (const T of this.ties) line(T.map((n) => P(this.root.worldToLocal(va.copy(n.p)))));
    neon(this.colors.accent, thick(P(this.head), 0.022, 0.8));
  }
  arm = (i) => {
    const r = this.rig.arms[i], U = bone(r.shoulder, r.elbow, 4), F = bone(r.elbow, r.hand, 4), c = this.colors;
    ctx.beginPath(); tube(U, upperW); tube(F, foreW);
    if (i) this.palm(F);
    paint(SKIN);
    shade(U, upperW, SKIN_DARK); shade(F, foreW, SKIN_DARK);
    if (i) { if (eye.fine) { ctx.beginPath(); this.fingers(F); stroke(SKIN_DARK, 0.7); } return; }
    // the gauntlet on his racket arm
    ctx.beginPath(); tube(F.slice(1), guardW); 
    if (eye.fine) stroke(INK, 1.2 * eye.ink);
    fill(STEEL);
    shade(F.slice(1), guardW, '#51659c');
    ctx.beginPath(); this.cuff(F, 1, 0.05); this.cuff(F, 3, 0.036); neon(c.accent, thick(F[1], 0.018, 1));
  };
  // a line straight across limb A at point k
  cuff(A, k, w) {
    const a = A[Math.max(0, k - 1)], b = A[Math.min(A.length - 1, k + 1)], p = A[k], n = Math.hypot(b.x - a.x, b.y - a.y) || 1, s = w * p.s;
    ctx.moveTo(p.x - (b.y - a.y) / n * s, p.y + (b.x - a.x) / n * s); ctx.lineTo(p.x + (b.y - a.y) / n * s, p.y - (b.x - a.x) / n * s);
  }
  // his free hand, open: the palm past the wrist, and the fingers
  palm(F) {
    const a = F[2], b = F[3], A = [b, pt(), pt()], ex = b.x - a.x, ey = b.y - a.y, n = Math.max(4, Math.hypot(ex, ey)), k = 0.055 * b.s / n;
    A[1].x = b.x + ex * k; A[1].y = b.y + ey * k; A[1].s = b.s; A[2].x = b.x + ex * k * 1.8; A[2].y = b.y + ey * k * 1.8; A[2].s = b.s;
    tube(A, palmW);
    this.tip = A;
  }
  fingers() { const [, a, b] = this.tip, nx = -(b.y - a.y), ny = b.x - a.x; for (const s of [-0.3, 0.3]) { ctx.moveTo(a.x + nx * s, a.y + ny * s); ctx.lineTo(b.x + nx * s * 0.8, b.y + ny * s * 0.8); } }
  swing = () => { this.racket.sweep(this.t, this.root); this.racket.draw(); };
  fist = () => {
    const h = this.racket.p(-0.035), g = this.racket.p(0.035), A = [h, g];
    ctx.beginPath(); tube(A, fistW); paint(SKIN);
    if (eye.fine) { ctx.beginPath(); for (const t of [0.15, 0.5, 0.85]) { const x = lerp(h.x, g.x, t), y = lerp(h.y, g.y, t), n = Math.hypot(g.x - h.x, g.y - h.y) || 1, s = 0.03 * h.s; ctx.moveTo(x - (g.y - h.y) / n * s, y + (g.x - h.x) / n * s); ctx.lineTo(x + (g.y - h.y) / n * s, y - (g.x - h.x) / n * s); } stroke(SKIN_DARK, 0.7); }
    // his other hand on the racket's throat
    if (this.M.grip > 0.6) { const f = P(this.rig.arms[1].hand); ctx.beginPath(); dot(f, 0.038 * f.s); paint(SKIN); }
  };
}
const QT = new Quaternion(), QI = new Quaternion(), vc2 = [V3(), V3()];
const SOLE = [[-0.045, -0.045], [0.02, -0.048], [0.09, -0.052], [0.155, -0.054]], footW = [0.033, 0.036, 0.034, 0.024], soleW = [0.038, 0.04, 0.043, 0.032];
const GA = new Float64Array(8), GB = new Float64Array(8), greaveW = [0.052, 0.058, 0.05, 0.036], neckW = [0.056, 0.05], palmW = [0.026, 0.03, 0.017], fistW = [0.036, 0.034];

// ---------------- the Octopus ----------------
const PURPLE = '#8f5bff', PURPLE_DARK = '#5b2fc0', PURPLE_DEEP = '#371a86', PURPLE_LIGHT = '#b795ff', UNDER = '#c79be8', CUP = '#7de9ff';
// his mantle from its foot up: [height, half width, half depth, how far forward]
const BAG = [[-0.06, 0.13, 0.13], [0.0, 0.212, 0.2], [0.08, 0.222, 0.21], [0.18, 0.214, 0.202], [0.27, 0.226, 0.214, 0.004], [0.355, 0.252, 0.236, 0.006], [0.44, 0.268, 0.254, -0.004], [0.55, 0.292, 0.28, -0.024], [0.67, 0.302, 0.294, -0.05], [0.79, 0.284, 0.282, -0.08], [0.89, 0.236, 0.238, -0.106], [0.965, 0.162, 0.165, -0.128], [1.01, 0.08, 0.082, -0.14], [1.022, 0.004, 0.004, -0.142]];
const VISOR = [4, 6], CURL = [[0.07, 0.002], [0.135, 0.006], [0.185, 0.026], [0.212, 0.062], [0.206, 0.098]];   // the visor's rings; the tips, out along the ground and up
const LEGS = 15, legR = Float64Array.from({ length: LEGS }, (_, k) => 0.013 + 0.082 * (1 - k / (LEGS - 1)) ** 1.05);
const ARMS = 12, armR = Float64Array.from({ length: ARMS }, (_, k) => 0.034 + 0.046 * (1 - k / (ARMS - 1)) ** 0.9), freeR = Float64Array.from({ length: ARMS + 5 }, (_, k) => 0.011 + 0.066 * (1 - k / (ARMS + 4)) ** 0.95);
// spots down his skin: [ring, angle, size]
const SPOTS = [[10, -1.1, 0.02], [9, 0.3, 0.024], [8, -2.4, 0.02], [9, 2.6, 0.022], [8, 1.9, 0.018], [7, -0.5, 0.022], [6, -2.8, 0.018], [7, 3.0, 0.02], [10, 1.2, 0.018], [6, 0.2, 0.018], [3, -0.7, 0.018], [2, -2.5, 0.02], [2, 0.6, 0.018], [3, 2.7, 0.017], [8, 0.9, 0.016], [10, -2.3, 0.017]];
// the circuit down his back: runs of [ring, angle]
const BACK = -Math.PI / 2, CIRCUIT = [[[12, 0], [11, 0], [10, 0], [9, 0], [8, 0], [7, 0], [6, 0], [5, 0], [4, 0], [3, 0], [2, 0], [1, 0]], [[9, 0], [8, 0.42], [7, 0.42], [6, 0.42], [5, 0.42]], [[8, 0], [7, -0.45], [6, -0.45], [5, -0.45], [4, -0.45], [3, -0.45]], [[5, 0], [4, 0.5], [3, 0.5], [2, 0.5]]];

// (their shadows need only some of the points; far off, so do they)
const LEG_CAST = [0, 3, 6, 9, 11], legCast = LEG_CAST.map((i) => legR[i]), ARM_CAST = [0, 4, 8, 11], armCast = ARM_CAST.map((i) => armR[i]), BAG_CAST = [0.2, 0.225, 0.28, 0.28, 0.16, 0.08];
const half = (A) => A.filter((_, k) => k % 2 === 0 || k === A.length - 1);

class Octopus extends Person {
  constructor() {
    super('octopus');
    this.rig = new OctopusRig(this.root);
    this.bag = ringSet(BAG); this.lag = V3(); this.lagV = V3();
    this.racket = new Racket(this.colors.glow, 'rgba(40,240,214,0.2)');
    this.legs = this.rig.legs.map((l) => ({ src: l, pts: Array.from({ length: LEGS }, () => V3()), A: null, z: 0, ox: Math.sin(l.az), oz: Math.cos(l.az) }));
    this.free = Array.from({ length: ARMS + 5 }, () => V3());
  }
  move(pose, info) {
    const { rig, dt } = this;
    rig.step(pose, info);
    const { body } = rig;
    // the bag of his mantle swings after him
    if (dt) {
      this.lagV.addScaledVector(this.acc, -0.32 * dt).addScaledVector(this.lag, -210 * dt).multiplyScalar(Math.exp(-7 * dt));
      this.lag.addScaledVector(this.lagV, dt);
      const l = this.lag.length(); if (l > 0.14) this.lag.multiplyScalar(0.14 / l);
    }
    this.pump = 1 + 0.018 * Math.sin(pose.t * 1.9);   // (he breathes)
    this.bag.forEach((r) => {
      const t = clamp01((r.y - 0.36) / 0.65), k = 1 + (this.pump - 1) * Math.min(1, t * 2.5);
      axes(r, body.quaternion);
      r.a = r.a0 * body.scale.x * k; r.b = r.b0 * body.scale.z * k;
      r.c.set(0, r.y, r.z0).applyMatrix4(body.matrix).addScaledVector(this.lag, t * t);
      // (heavy at the top: it dips as it swings)
      r.c.y -= this.lag.length() * 0.35 * t * t;
    });
    // walking tentacles: the rig's, with tips that run out along the ground and curl
    for (const l of this.legs) {
      const { pts, src, ox, oz } = l;
      for (let k = 0; k < 10; k++) pts[k].copy(src.pts[k]);
      CURL.forEach(([x, y], k) => { pts[10 + k].copy(pts[9]); pts[10 + k].x += ox * x; pts[10 + k].y += y; pts[10 + k].z += oz * x; });
      soften(pts, 1, LEGS - 1);
      for (let k = 0; k < LEGS; k++) pts[k].y = Math.max(pts[k].y, legR[k] * 0.9);
    }
    // the free one: its tip curls, or is wound round the racket too
    const A = rig.arms[1].pts, F = this.free;
    for (let k = 0; k < ARMS; k++) F[k].copy(A[k]);
    va.subVectors(A[ARMS - 1], A[ARMS - 2]).normalize();
    vb.crossVectors(va, UP); if (vb.lengthSq() < 1e-3) vb.set(1, 0, 0); vb.normalize();
    for (let k = ARMS; k < F.length; k++) { va.applyAxisAngle(vb, 0.66 - 0.4 * rig.grip); F[k].copy(F[k - 1]).addScaledVector(va, (0.036 - 0.003 * (k - ARMS)) * (1 - 0.7 * rig.grip)); }
    this.racket.set(va.copy(rig.racket.position).addScaledVector(rig.shaft, 0.04), rig.racket.quaternion);
  }

  paint() {
    const { rig, bag, legs } = this;
    see(bag);
    const mid = P(bag[4].c).z;
    legs.forEach((l, i) => { l.A = l.pts.map(P); l.z = l.A[6].z; layer(mid + 1.5 + (l.z - mid) * 0.2, this.leg, i); });
    layer(mid + 1.5, this.web);
    layer(mid, this.mantle);
    const place = (z) => (z > mid + 0.02 ? mid + 3 : mid - 2);
    [rig.arms[0].pts, this.free].forEach((pts, i) => {
      const A = pts.map(P), q = place((A[8].z + A[11].z) / 2);
      layer(q, i ? this.freeArm : this.racketArm, A);
      if (!i) {
        const hoop = this.racket.p(HOOP.c).z, w = place(hoop) + 0.01;
        layer(hoop > A[11].z ? Math.max(w, q + 0.01) : Math.min(w, q - 0.01), this.swing);
        layer(q - 0.02, this.coil);
      }
    });
    paintLayers();
  }
  cast() {
    const few = (A, I) => I.map((i) => A[i]);
    for (const l of this.legs) shadow(few(l.pts, LEG_CAST), legCast);
    shadow(few(this.rig.arms[0].pts, ARM_CAST), armCast); shadow(few(this.free, ARM_CAST), armCast);
    shadow([1, 4, 7, 9, 11, 12].map((i) => this.bag[i].c), BAG_CAST);
  }
  // a tentacle: ink, colour, its shaded side, the pale underside where that
  // shows, with its cups, and lights along its back
  tentacle(A, W, pts, n, lights) {
    const by = eye.fine ? 1 : 2;   // (every point, or every other)
    if (by > 1) { A = half(A.slice(0, n)); W = half(Array.from(W).slice(0, n)); pts = half(pts.slice(0, n)); n = A.length; }
    ctx.beginPath(); tube(A, W, null, null, n, true); stroke(INK, 2 * eye.ink);
    dot(A[0], W[0] * A[0].s); fill(PURPLE);
    shade(A, W, PURPLE_DARK, n);
    if (!eye.mid) return;
    // which way its underside faces, carried along from the root
    let any = false;
    vc.set(0, -1, 0);
    for (let k = 0; k < n; k++) {
      va.subVectors(pts[Math.min(n - 1, k + 1)], pts[Math.max(0, k - 1)]).normalize();
      vc.addScaledVector(va, -vc.dot(va)).normalize();
      vb.subVectors(eye.at, pts[k]).normalize();
      const u = A[Math.max(0, k - 1)], v = A[Math.min(n - 1, k + 1)], l = Math.hypot(v.x - u.x, v.y - u.y) || 1, nx = -(v.y - u.y) / l, ny = (v.x - u.x) / l, m = eye.m;
      const sx = ((m[0] * vc.x + m[1] * vc.y + m[2] * vc.z) * nx - (m[4] * vc.x + m[5] * vc.y + m[6] * vc.z) * ny) / eye.k, th = Math.atan2(sx, vc.dot(vb));
      const q = 0.72 * smooth(clamp01((k * by - 1.5) / 3));
      UA[k] = Math.sin(Math.max(-Math.PI / 2, Math.min(Math.PI / 2, th - q))); UB[k] = Math.sin(Math.max(-Math.PI / 2, Math.min(Math.PI / 2, th + q)));
      UN[k * 2] = nx; UN[k * 2 + 1] = ny;
      if (UB[k] - UA[k] > 0.25) any = true;
    }
    if (any) {
      ctx.beginPath(); tube(A, W, UA, UB, n); fill(UNDER);
      if (eye.fine) {
        ctx.beginPath();
        for (let k = 2; k < n - 1; k++) for (const h of [0, 0.5]) {
          const w = W[k] * A[k].s, wide = UB[k] - UA[k];
          if (wide < 0.35) continue;
          const o = (UA[k] + UB[k]) / 2 * w, j = Math.min(n - 1, k + 1), x = lerp(A[k].x, A[j].x, h), y = lerp(A[k].y, A[j].y, h);
          dot({ x: x + UN[k * 2] * o, y: y + UN[k * 2 + 1] * o }, Math.max(0.5, w * 0.2 * Math.min(1, wide)));
        }
        fill(PURPLE_DEEP);
      }
    }
    if (lights) {
      ctx.beginPath();
      for (let k = 2 / by; k < n - 2 / by; k += 2 / by) {
        // (along its back: opposite its underside)
        const th = Math.asin(Math.max(-1, Math.min(1, (UA[k] + UB[k]) / 2))), w = W[k] * A[k].s;
        const o = UB[k] - UA[k] > 0.2 ? (th > 0 ? -0.6 : 0.6) : 0;
        dot({ x: A[k].x + UN[k * 2] * o * w, y: A[k].y + UN[k * 2 + 1] * o * w }, Math.max(0.6, 0.0125 * A[k].s));
      }
      fill(CUP);
    }
  }
  leg = (i) => { const l = this.legs[i]; this.tentacle(l.A, legR, l.pts, LEGS, true); };
  // skin stretched between the tentacles, high up
  web = () => {
    const L = this.legs, n = L.length;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = L[i].A, b = L[(i + 1) % n].A, x = (a[2].x + b[2].x) / 2, y = (a[2].y + b[2].y) / 2;
      ctx.moveTo(a[0].x, a[0].y); ctx.lineTo(a[4].x, a[4].y); ctx.quadraticCurveTo(x, y, b[4].x, b[4].y); ctx.lineTo(b[0].x, b[0].y); ctx.closePath();
    }
    paint('#45219f');
  };
  mantle = () => {
    const G = this.bag, c = this.colors, top = P(G[12].c), low = P(G[1].c), t = this.t;
    ctx.beginPath(); hull(G, 1);
    // lit round the edge, like a tube of neon
    if (eye.mid) { ctx.globalAlpha = 0.22; stroke(c.glow, thick(low, 0.1)); ctx.globalAlpha = 1; }
    stroke(c.glow, thick(low, 0.034, 1.4));
    const g = ctx.createLinearGradient(top.x, top.y, low.x, low.y);
    g.addColorStop(0, '#a77bff'); g.addColorStop(0.5, PURPLE); g.addColorStop(1, '#5a30bd');
    fill(g);
    if (eye.mid) {
      ctx.globalAlpha = 0.42;
      ctx.beginPath(); dark(G, 1, 12); fill(PURPLE_DEEP);
      ctx.beginPath(); dark(G, 1, 12, 0.42); fill(PURPLE_DEEP);
      ctx.globalAlpha = 1;
    }
    if (eye.fine) {
      // wet shine, where the lamps catch the bag of him
      const r = G[9], al = r.phi + Math.max(-r.h * 0.6, Math.min(r.h * 0.6, r.tL * 0.6)), p = on(r, al), q = on(G[10], al);
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(q.y - p.y, q.x - p.x)); ctx.beginPath(); ctx.ellipse(0, 0, 0.075 * p.s, 0.034 * p.s, 0, 0, TAU); ctx.globalAlpha = 0.34; fill('#ffffff'); ctx.restore();
    }
    if (eye.mid) {
      // spots that pulse with the beat of him
      ctx.globalAlpha = 0.55 + 0.35 * Math.sin(t * 3.1);
      ctx.beginPath();
      for (const [i, al, w] of SPOTS) {
        const r = G[i], u = Math.abs(wrap(al - r.phi)) / Math.max(1e-3, r.h);
        if (u > 0.9) continue;
        const p = on(r, al), s = w * p.s * (1.05 - 0.5 * u * u);
        ctx.moveTo(p.x + s, p.y); ctx.arc(p.x, p.y, s, 0, TAU);
      }
      fill(c.accent);
      ctx.globalAlpha = 1;
    }
    // the circuit down his back, a light running down it
    if (shows(G[7], BACK) || shows(G[4], BACK)) {
      ctx.beginPath();
      const ends = [];
      for (const run of CIRCUIT) {
        let on_ = false, last = null;
        for (const [i, al] of run) {
          if (!shows(G[i], BACK + al)) { on_ = false; continue; }
          const p = on(G[i], BACK + al);
          if (on_) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
          on_ = true; last = p;
        }
        if (last && run !== CIRCUIT[0]) ends.push(last);
      }
      neon(c.glow, thick(low, 0.015, 0.8), 0.22);
      if (eye.mid) {
        ctx.beginPath();
        for (const p of ends) dot(p, Math.max(0.9, 0.022 * p.s));
        const u = (t * 0.5 % 1) * 10 + 1, i = Math.floor(u), a = G[12 - i], b = G[Math.max(1, 11 - i)];
        if (shows(a, BACK) && shows(b, BACK)) { const p = on(a, BACK), q = on(b, BACK), f = u - i; dot({ x: lerp(p.x, q.x, f), y: lerp(p.y, q.y, f) }, Math.max(1, 0.026 * p.s)); }
        fill('#d8fffa');
      }
    }
    // the visor round the front of him, his eyes lit behind it
    if (shows(G[5], FWD - 0.95) || shows(G[5], FWD + 0.95) || shows(G[5], FWD)) {
      const V = this.visor || (this.visor = ringSet([[0, 1, 1], [0, 1, 1], [0, 1, 1]]));
      between(V[0], G[4], G[5], 0.35); between(V[1], G[5], G[6], 0); between(V[2], G[5], G[6], 0.72);
      const A = [];
      for (const [k, w] of [[0, 0.72], [1, 0.92], [2, 0.74]]) A.push(on(V[k], edge(V[k], FWD, -w), 0.012));
      A.push(on(V[2], edge(V[2], FWD), 0.016));
      for (const [k, w] of [[2, 0.74], [1, 0.92], [0, 0.72]]) A.push(on(V[k], edge(V[k], FWD, w), 0.012));
      A.push(on(V[0], edge(V[0], FWD), 0.016));
      ctx.beginPath(); blob(A);
      if (eye.mid) stroke(c.glow, thick(low, 0.026, 1));
      fill('#0b0618');
      for (const s of [-1, 1]) {
        const al = FWD - this.rig.look + s * 0.36, u = Math.abs(wrap(al - V[1].phi)) / V[1].h;
        if (u > 0.93) continue;
        const p = on(V[1], al, 0.014), w = Math.max(1, 0.052 * p.s * Math.sqrt(1 - u * u * 0.9)), h = Math.max(0.8, 0.031 * p.s * this.rig.blink);
        if (eye.mid) { ctx.globalAlpha = 0.35; ctx.beginPath(); ctx.ellipse(p.x, p.y, w * 1.7, h * 1.9, 0, 0, TAU); fill(c.accent); ctx.globalAlpha = 1; }
        ctx.beginPath(); ctx.ellipse(p.x, p.y, w, h, 0, 0, TAU); fill(c.accent);
        if (eye.fine) { ctx.beginPath(); ctx.ellipse(p.x, p.y, w * 0.45, h * 0.5, 0, 0, TAU); fill('#ffd9ef'); }
      }
    }
  };
  racketArm = (A) => this.tentacle(A, armR, this.rig.arms[0].pts, ARMS, false);
  freeArm = (A) => this.tentacle(A, freeR, this.free, A.length, false);
  swing = () => { this.racket.sweep(this.t, this.root); this.racket.draw(); };
  // the tip of the racket tentacle, wound round the handle
  coil = () => {
    for (let k = 0; k < 3; k++) {
      const a = this.racket.p(-0.062 + k * 0.046, -0.034 + k * 0.004), b = this.racket.p(-0.04 + k * 0.046, 0.034 - k * 0.004), n = Math.hypot(b.x - a.x, b.y - a.y);
      // (seen along the handle's own flat side, the turns still show)
      if (n < 0.05 * a.s) { const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, u = this.racket.p(0), v = this.racket.p(0.2), l = Math.hypot(v.x - u.x, v.y - u.y) || 1, w = 0.03 * a.s; a.x = x + (v.y - u.y) / l * w; a.y = y - (v.x - u.x) / l * w; b.x = x - (v.y - u.y) / l * w; b.y = y + (v.x - u.x) / l * w; }
      ctx.beginPath(); tube([a, b], coilW[k]); paint(PURPLE, 0.8);
    }
  };
}
const UA = new Float64Array(32), UB = new Float64Array(32), UN = new Float64Array(64), coilW = [[0.026, 0.026], [0.023, 0.023], [0.019, 0.019]];
const ts = V3(), tu = V3();
// round every joint off
function soften(A, i0, i1) {
  for (let n = 0; n < 2; n++) {
    ts.copy(A[i0 - 1]);
    for (let k = i0; k < i1; k++) { tu.copy(A[k]); A[k].multiplyScalar(2).add(ts).add(A[k + 1]).multiplyScalar(0.25); ts.copy(tu); }
  }
}

// ---------------- drawing them ----------------
const make = (id) => (id === 'octopus' ? new Octopus() : new Philosopher());
// how much of the detail can be seen: s px to the metre on the screen, at
// graphics level lod (0 Smooth, 1 Balanced, 2 Sharp)
function detail(s, lod) {
  eye.mid = s > 11; eye.fine = lod > 0 && s > 30;
  eye.ink = Math.max(0.45, Math.min(2.2, s * 0.0135));
}

// The player p of match g on the court of renderer r, through its camera, to
// ctx. under: see draw()
CT.drawPlayer2d = (to, r, g, p, pose, under) => {
  const o = person(r, g, p, pose);
  look(r.cam, o.root); lit(r.cam, o.root);
  detail(pxyz(0, 1, 0).s, r.quality);
  // (the strongest few: they're big and see-through, so slow to fill)
  light.shadows.sort((a, b) => b.i - a.i);
  light.shadows.length = Math.min(light.shadows.length, [0, 2, 3][r.quality]);
  o.draw(to, under);
};
// The same, onto a card that stands at their feet facing the camera (3D
// themes, 3D players off): their feet at x, y on it, `scale` px to the model's metre
CT.drawCard2d = (to, r, g, p, pose, x, y, scale) => {
  const o = person(r, g, p, pose), c = r.cam, d = Object.assign(o.cam || (o.cam = {}), c);
  look(c, o.root);
  const at = pxyz(0, 0, 0), k = scale / at.s;
  d.f = c.f * k; d.cx = x + (c.cx - at.x) * k; d.cy = y + (c.cy - at.y) * k;
  look(d, o.root); lit(d, o.root);
  detail(scale, Math.max(1, r.quality));
  light.shadows.length = 0;   // (render3d.js throws them)
  o.draw(to);
};
function person(r, g, p, pose) {
  const set = r.people || (r.people = []);
  let o = set[p.side];
  if (!o || o.id !== p.ch.id) o = set[p.side] = make(p.ch.id);
  if (pose.t !== o.t) o.step(pose, g, p);   // (paused, they hold still)
  return o;
}

// ---------------- the menu's cards ----------------
// A character on their own on a court, playing shots at a ball that comes to
// them (a forehand, a backhand and a serve, over and over), or just standing there
const SHOTS = ['fh', 'bh', 'serve'], SHOT_EVERY = 2.05, STAND = -11, TAPE = 0.28;
class Showcase {
  constructor(id) {
    this.who = make(id); this.id = id; this.at = 0; this.last = null; this.playing = false;
    const ball = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, spin: 0, side: 0, active: false, inFlight: false, bounces: 0, lastHitter: null };
    this.p = { side: 0, fwd: 1, x: 0, y: STAND, ch: CT.CHARACTERS[id], moving: false, v: 0, dirX: 0, dirY: 0, swing: -1, swingWing: 'fh', anim: 0, plan: null };
    this.g = { phase: 'idle', server: -1, ball, control: ['cpu', 'cpu'], players: [this.p] };
    for (let i = 0; i < 30; i++) this.step(1 / 30, false);
  }
  step(dt, play) {
    const { g, p } = this, b = g.ball;
    if (play !== this.playing) { this.playing = play; this.at = 0; this.shot = -1; b.active = false; g.phase = 'idle'; g.server = -1; p.swing = -1; }
    if (p.swing >= 0) { p.swing += dt / TAPE; if (p.swing > 1.2) p.swing = -1; }
    if (play) {
      const was = this.at, n = Math.floor((this.at += dt) / SHOT_EVERY), t = this.at - n * SHOT_EVERY, kind = SHOTS[n % 3];
      if (n !== this.shot) {
        this.shot = n; this.fed = false; b.active = b.inFlight = false; b.lastHitter = null;
        const serve = kind === 'serve'; g.phase = serve ? 'preServe' : 'rally'; g.server = serve ? 0 : 1;
      }
      const feed = kind === 'serve' ? 0.45 : 0.25;
      if (!this.fed && t >= feed) { this.fed = true; this.feed(kind); }
      else if (b.active) for (let i = Math.max(1, Math.round((this.at - was) * 120)); i > 0; i--) {
        const vz = b.vel.z; if (CT.stepBall(b, 1 / 120) === 'bounce') b.bounces++;
        // struck: a serve at the top of its toss, the rest as they reach the racket
        if (b.lastHitter !== 0 && (kind === 'serve' ? vz <= 0.05 : b.pos.y <= STAND + 0.55 * this.who.root.scale.x)) this.hit(kind);
      }
      if (b.lastHitter === 0 && b.pos.y > STAND + 9) b.active = false;
    }
    p.anim += dt;
    this.who.step({ t: p.anim, swing: p.swing, wing: p.swingWing, running: false, toss: g.phase === 'toss' && p.swing < 0, speed: 0, lean: 0, stride: 0, jump: -1 }, g, p);
  }
  feed(kind) {
    const { g } = this, b = g.ball;
    b.active = true; b.bounces = 0; b.spin = 0; b.side = 0;
    if (kind === 'serve') { g.phase = 'toss'; b.inFlight = false; b.lastHitter = -1; b.pos = { x: 0.25, y: STAND + 0.35, z: 1.5 }; b.vel = { x: 0, y: 0, z: 5.3 }; return; }
    // (0.84 s away, and up at his waist when it gets here)
    const x = kind === 'fh' ? 0.95 : -0.85;
    b.inFlight = true; b.lastHitter = 1; b.spin = 1; b.pos = { x: x * 0.6, y: STAND + 10.4, z: 1.6 }; b.vel = { x: x * 0.48, y: -12.6, z: 0.9 };
  }
  hit(kind) {
    const { g, p } = this, b = g.ball;
    p.swing = 0; p.swingWing = kind; g.phase = 'rally'; g.server = 1;
    b.lastHitter = 0; b.inFlight = true; b.bounces = 0; b.spin = kind === 'serve' ? 0.3 : 1; b.vel = kind === 'serve' ? { x: -2, y: 34, z: -2 } : { x: kind === 'fh' ? -3 : 2, y: 21, z: 3.4 };
  }
}
const shows2d = {};
// Draws character id's card, w by h px, at t seconds. play: their shots, or standing still
CT.drawPortrait = (to, id, w, h, t, play) => {
  const o = shows2d[id] || (shows2d[id] = new Showcase(id)), { who, g, p } = o, b = g.ball;
  const dt = o.last == null ? 0 : t - o.last; o.last = t;
  if (dt > 0) o.step(Math.min(dt, 1 / 20), play);
  // from in front, a little above and to one side, with a long lens
  const D = 11, k = who.root.scale.x, s = (h - 6) / 2.8, az = -0.34, up = 0.13, mid = 1.05 * k;
  const cam = { x: Math.sin(az) * Math.cos(up) * D, y: STAND + Math.cos(az) * Math.cos(up) * D, z: mid + Math.sin(up) * D, f: s / k * D, cx: w / 2, cy: h - 6 - 1.05 * s * Math.cos(up) };
  const cu = Math.cos(up), su = Math.sin(up), ca = Math.cos(az), sa = Math.sin(az);
  cam.F = { x: -sa * cu, y: -ca * cu, z: -su }; cam.R = { x: -ca, y: sa, z: 0 }; cam.U = { x: -sa * su, y: -ca * su, z: cu };
  look(cam, who.root);
  shine(cam, who.root, cam.F.x * -0.3 - cam.R.x * 0.7, cam.F.y * -0.3 - cam.R.y * 0.7, 0.75);
  light.left = '#ff9a4a'; light.right = '#3fdcff'; light.shadows.length = 0;
  detail(s * 1.4, 2); eye.ink = Math.max(0.6, s * 0.0135);
  const f = pxyz(0, 0, 0), c = who.colors;
  to.save();
  to.beginPath(); to.ellipse(f.x, f.y, 0.62 * s, 0.62 * s * 0.24, 0, 0, TAU);
  to.fillStyle = 'rgba(0,0,0,0.4)'; to.fill(); to.strokeStyle = c.glow; to.globalAlpha = 0.5; to.lineWidth = 1.2; to.stroke();
  to.restore();
  const ball = () => {
    if (!b.active) return;
    const q = P(who.root.worldToLocal(va.set(b.pos.x, b.pos.z, -b.pos.y))), far = Math.abs(b.pos.y - STAND), a = clamp01(1.3 - far / 2.6);
    if (a <= 0) return;
    to.save(); to.globalAlpha = a;
    CT.R2D.inkBall(to, q.x, q.y, 0.05 * s, { ...CT.R2D.BALL_LOOK, long: 0, flat: 0, roll: t * 9, ax: 0.8, ay: 0.6, az: 0 });
    to.restore();
  };
  who.draw(to); ball();
};
CT.people2dReady();
