// How the players move, both the 3D ones (Settings > 3D players,
// js/people3d.js) and the drawn ones (js/people2d.js): from the game's pose
// (render.js playerPose) to joints in space, each frame. Walk cycle, ready
// position, and the strokes, played from motion capture of real players
// (js/strokes.js) and fitted to the real ball.
// Nothing here draws, or feeds back into the game.
import * as THREE from './vec3.js';   // (the few parts of three.js it needs, so the flat court doesn't load all of it)
import { STROKES, STEP, T0, N as SN, CH, W } from './strokes.js';

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp01 = (x) => Math.max(0, Math.min(1, x));
export const smooth = (x) => x * x * (3 - 2 * x);

// Local frame of the model: rx to its right, up, fw towards the net.
// three.js: +z is forward, so its right hand is -x.
export const L = (rx, up, fw) => new THREE.Vector3(-rx, up, fw);
export const set = (v, rx, up, fw) => v.set(-rx, up, fw);

function cubicPt(out, a, b, c, d, t) {
  const u = 1 - t;
  return out.set(0, 0, 0).addScaledVector(a, u * u * u).addScaledVector(b, 3 * u * u * t).addScaledVector(c, 3 * u * t * t).addScaledVector(d, t * t * t);
}

const tv = new THREE.Vector3(), tw = new THREE.Vector3();
// The ready position: racket out in front, head up and to the left
function readyAt(spd, t, st, out) {
  const bob = Math.sin(t * 6) * 0.03 * (1 - spd) + Math.sin(st) * 0.07 * spd;
  set(out.h, 0.36, 0.98 + bob - 0.05 * spd, 0.45);
  set(out.d, -0.45, lerp(0.85, 0.5, spd), 0.5).normalize();
  set(out.n, 1, 0, 0.2);
  return out;
}
const mk = () => ({ h: new THREE.Vector3(), d: new THREE.Vector3(), n: new THREE.Vector3() });
const A0 = mk();

// ---------------- the strokes ----------------
// Each stroke is a table of poses on its own clock tau (0: the ball is
// struck), from the ready position and back to it: the chest's and hips'
// turn, how low the hips are, the lean, both hands (from their shoulders,
// in the chest's turned frame), where the racket points and its strings
// face, and the elbows. Forehands, the Octopus's two-handed backhand and the
// volleys are real players' strokes (big and high for the
// Philosopher, flat for the Octopus); the one-handed backhand, slices, serve and
// smash are drawn after them (tools/strokes/build.py).
const SV = new Float32Array(W), VECS = ['h', 'd', 'n', 'e', 'f', 'fe'];
const mkStroke = () => ({ hy: 0, sy: 0, drop: 0, air: 0, lean: 0, bend: 0, grip: 0,
  h: new THREE.Vector3(), d: new THREE.Vector3(), n: new THREE.Vector3(), e: new THREE.Vector3(), f: new THREE.Vector3(), fe: new THREE.Vector3() });
function strokeAt(tab, tau, out) {
  const x = Math.max(0, Math.min(SN - 1, (tau - T0) / STEP));
  const i = Math.min(SN - 2, Math.floor(x)), u = x - i, u2 = u * u, u3 = u2 * u;
  const i0 = Math.max(0, i - 1) * W, i1 = i * W, i2 = (i + 1) * W, i3 = Math.min(SN - 1, i + 2) * W;
  // (Catmull-Rom; 0.005 = its 1/2 times the table's 1/100)
  for (let c = 0; c < W; c++) {
    const p0 = tab[i0 + c], p1 = tab[i1 + c], p2 = tab[i2 + c], p3 = tab[i3 + c];
    SV[c] = 0.005 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (3 * p1 - p0 - 3 * p2 + p3) * u3);
  }
  out.hy = SV[CH.hy[0]]; out.sy = SV[CH.sy[0]]; out.drop = SV[CH.drop[0]]; out.air = SV[CH.air[0]];
  out.lean = SV[CH.lean[0]]; out.bend = SV[CH.bend[0]]; out.grip = clamp01(SV[CH.grip[0]]);
  for (let j = 0; j < VECS.length; j++) { const k = VECS[j], o = CH[k][0]; out[k].set(SV[o], SV[o + 1], SV[o + 2]); }
  out.d.normalize();
  return out;
}
// Each kind of stroke: how long before the ball it starts (its table is the
// ready position until then), and when its table is back in the ready
// position after; how far the feet turn with the hips (an open stance on
// the forehand, closed on the backhand, side-on to serve)
const KIND = {
  fh: { start: 0.95, end: 0.8, stance: 0.35 }, bh: { start: 0.95, end: 0.8, stance: 0.65 },
  fhv: { start: 0.6, end: 0.6, stance: 0.5 }, bhv: { start: 0.6, end: 0.6, stance: 0.6 },
  fhs: { start: 0.95, end: 0.8, stance: 0.5 }, bhs: { start: 0.95, end: 0.8, stance: 0.65 },   // (slices)
  oh: { start: 0.95, end: 0.8, stance: 0.8 }, serve: { start: 0.95, end: 0.8, stance: 0.85 },
  catch: { start: 1.3, end: 1.3, stance: 0.85 },   // (a toss that isn't hit; no ready position either side of it)
};
const SWING_T = 0.28;       // the game's swing: p.swing 0 to 1 in this many seconds after contact
const SERVE_SET = -0.7;     // on the serve's clock: standing ready to toss
const TROPHY = -0.17, HOLD = 0.03;   // where a player waits, barely moving, for a swipe to hit the toss with,
const TOSS_LET = 0.1;       // until this long past its top (s), when he does: he catches it,
const CATCH_Z = 1.6;        // at this height (m), beside his head,
const CATCH_END = 0.62;     // and is back ready to toss this long after
const SLICE_BY = -0.2;      // a backswing can still turn into a slice's until here on its clock
const RL = 0.57;            // hand to the racket's sweet spot
const CATCH_UP = 0.08, CATCH_UP_SERVE = 0.05;   // an early or late swing catches up with its clock in this long
const XF = 0.18;            // a change of stroke mid-way blends across in this long
const HEAD_C = 0.5, KO_BACK = -0.12;   // the racket head's middle, along the shaft from the hand; behind the back: behind this
// A jumping shot: the legs load, the back one drives him up and forward, the
// front knee leads; he meets the ball near the top of the leap, his hips
// turning through as the back leg kicks up behind him, and he comes down on
// the front foot first. (a leap's own time runs from 0, off the ground, to 1, down)
const JUMP_LEAD = 0.18;     // off the ground this long before contact,
const JUMP_LAND = 0.38;     // and down this long after it
const JUMP_T = JUMP_LEAD + JUMP_LAND, JUMP_H = 0.34;   // (0.4 m up, for as long as gravity takes)
const JUMP_LATE = 0.24;     // a jump nobody saw coming, only from contact: lower
const JUMP_LOAD = 0.13;     // how far the legs bend for it
const JUMP_DRIVE = 0.08;    // and how long they take to straighten
const JUMP_STEP = 1.28;     // when the back foot is down too, on the leap's clock
const JUMP_IN = 0.2;        // how far into the court it carries him
const JUMP_HIPS = 0.4, JUMP_CHEST = 0.15;   // how much further his hips and shoulders turn through (radians);
const JUMP_CROSS = 0.17, JUMP_AIM = 0.65;   // up to this share more for a shot this far crosscourt (radians), and less for one hit inside-out
// A lunge (the game's: game.js checkLunge, lungePose): the far leg strides
// across towards the ball, long and low, the hips turned that way, the back
// foot left trailing; and after the hit that back foot comes through and
// lands one more step on, the body rising over it. (in the model's metres, radians)
const LG_STEP = [0.42, 0.2];       // the stride across, past where he stands as he meets it (+ [1] * q)
const LG_LOW = [0.11, 0.11];       // how much lower
const LG_SHIFT = [0.2, 0.12];      // how far the hips go out over the front leg
const LG_LEAN = 0.3, LG_HIPS = 1.05;   // the trunk leans over it, the hips turn
// Chasing a lob back (Motion.step): side-on (radians) when the smash is
// LOB_SIDE_AT s off, back to the net before that (radians), once their run
// takes them LOB_BACK_FROM m back; and which way the racket shoulder goes
const LOB_SIDE_ON = 1.35, LOB_TURN_BACK = 2.75, LOB_SIDE_AT = 0.85, LOB_BACK_FROM = 0.6, LOB_SIDE_SIGN = -1;
const LG_ON = [0.06, 0.66];        // the back foot comes through between these shares of the step on,
const LG_ON_X = 0.36;              // to here, outside him, to push off home from
const LG_REACH = [0.55, 0.42];     // (the Octopus: how far its tentacles stride out, and trail)
const LEG = 0.855;                 // hip to ankle, all but straight
const leapY = (u, h) => (u > 0 && u < 1 ? 4 * h * u * (1 - u) : 0);
const JUMP_PRE = leapY(JUMP_LEAD / JUMP_T, JUMP_H);   // how high up he meets the ball
// up from 0 at a to 1 at b, back to 0 from c to d
const swell = (x, a, b, c, d) => smooth(clamp01((x - a) / (b - a))) * (1 - smooth(clamp01((x - c) / (d - c))));

// ---------------- 3D-only movement ----------------
// What the flat sprites can't do: feet that stay planted on the court and
// step (side shuffles, crossovers when sprinting, a split step as the
// opponent hits, a lunge to a wide ball), the strokes above, the racket
// meeting the real ball where it is. All in the model's own frame (three.js
// units, before its 1.15 scale); the feet are kept in world space so they
// don't slide.
const SHOULDER_PH = 1.42;   // shoulder height of the Philosopher at rest
const UPV = new THREE.Vector3(0, 1, 0);
const CONTACT_Z = 0.3;      // where a ground stroke is met, in front of the body (the game's own, 0.35 m)
const HAND_FRONT = 0.28, HAND_OUT = 0.42;   // the racket hand at contact: at least this far out in front
const QX = new THREE.Vector3(), QY = new THREE.Vector3(), QZ = new THREE.Vector3(), QM = new THREE.Matrix4();
const quatOf = (q, d, n) => {
  const Y = QY.copy(d).normalize();
  const Z = QZ.copy(n).addScaledVector(Y, -n.dot(Y));
  if (Z.lengthSq() < 1e-4) Z.set(0, 0, 1).addScaledVector(Y, -Y.z);
  Z.normalize();
  const X = QX.crossVectors(Y, Z);
  return q.setFromRotationMatrix(QM.makeBasis(X, Y, Z));
};
const STILL = { g: { ball: null, phase: '' }, p: { moving: false, v: 0, dirX: 0, dirY: 0, side: 0, ch: { speed: 5, overheadZ: 2.4 } } };
// a whole pose: racket hand and its turn, free hand, both elbows' bend, the turns of chest and hips, crouch, lean
const mkPose = () => ({ h: new THREE.Vector3(), q: new THREE.Quaternion(), off: new THREE.Vector3(), eh: new THREE.Vector3(), feh: new THREE.Vector3(),
  ty: 0, hy: 0, crouch: 0, lean: 0, bend: 0, air: 0, grip: 0 });
const copyPose = (o, a) => {
  o.h.copy(a.h); o.q.copy(a.q); o.off.copy(a.off); o.eh.copy(a.eh); o.feh.copy(a.feh);
  o.ty = a.ty; o.hy = a.hy; o.crouch = a.crouch; o.lean = a.lean; o.bend = a.bend; o.air = a.air; o.grip = a.grip;
  return o;
};
const blendPose = (o, a, b, u) => {
  o.h.lerpVectors(a.h, b.h, u); o.q.slerpQuaternions(a.q, b.q, u); o.off.lerpVectors(a.off, b.off, u);
  o.eh.lerpVectors(a.eh, b.eh, u); o.feh.lerpVectors(a.feh, b.feh, u);
  o.ty = lerp(a.ty, b.ty, u); o.hy = lerp(a.hy, b.hy, u); o.crouch = lerp(a.crouch, b.crouch, u); o.lean = lerp(a.lean, b.lean, u);
  o.bend = lerp(a.bend, b.bend, u); o.air = lerp(a.air, b.air, u); o.grip = lerp(a.grip, b.grip, u);
  return o;
};
const EH_R = L(0.6, -1, -0.2), EH_L = L(-0.6, -1, -0.2);   // elbows hanging: down and out
const EU = new THREE.Euler(0, 0, 0, 'YXZ'), EM = new THREE.Matrix4();
const FD = new THREE.Vector3();
const QF = new THREE.Quaternion(), QF2 = new THREE.Quaternion(), QI = new THREE.Quaternion();

class Motion {
  // style: whose strokes (js/strokes.js); shoulders: where his shoulders
  // are from the hips, in the chest's frame
  constructor(shoulderY, style = 'philosopher', shoulders = [L(0.2, 0.55, 0), L(-0.2, 0.55, 0)]) {
    this.shY = shoulderY;
    this.S0 = shoulders;
    const tab = (k) => STROKES[`${style}.${k}`] || STROKES[k];
    this.tabs = { fh: tab('fh'), bh: tab('bh'), fhv: tab('fhv'), bhv: tab('bhv'), oh: tab('oh'), serve: tab('serve'),
      fhs: tab('fhs'), bhs: tab('bhs'), catch: tab('catch') };
    this.grip = 0; this.shiftS = new THREE.Vector3(); this.lowS = 0;
    this.feet = [0, 1].map(() => ({ w: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), air: false, t: 0, dur: 0.2, h: 0.08 }));
    this.ready = false;
    this.lastHitter = null; this.split = 0;
    this.wing = null; this.over = false; this.vol = false; this.locked = false;
    this.wasSwing = false;
    this.stk = null;   // the stroke being played: { kind, s, tab, phase: 'pre' | 'swing' | 'post', tau, k, hit }
    this.P = mkStroke(); this.P0 = mkStroke(); this.PL = mkStroke();
    this.koC = new THREE.Vector3(); this.koD = new THREE.Vector3();
    this.koTop = 1.55; this.koHalf = 0.38;   // (where the body hides it: up to the shoulders, or a tall mantle's top; and its half width)
    this.cur = mkPose(); this.rdy = mkPose(); this.from = mkPose(); this.o = mkPose(); this.xf = 0;
    this.fitH = new THREE.Vector3(); this.fitQ = new THREE.Quaternion(); this.fitHS = new THREE.Vector3(); this.fitQS = new THREE.Quaternion(); this.fitOn = false;
    this.lastT = null;
    this.pc = new THREE.Vector3(); this.pcF = new THREE.Vector3();
    // where the racket hand and the racket should be as it meets the ball (his frame), and how
    // far his body has to go out for the arm to get there (now, and by then)
    this.fitAt = new THREE.Vector3(); this.fitD = new THREE.Vector3(0, 1, 0); this.reachK = 0;
    this.ex = new THREE.Vector3(); this.exS = new THREE.Vector3(); this.shiftC = new THREE.Vector3();
    this.spot = { x: 0, y: 0 };
    this.lf = { id: null, from: new THREE.Vector3(), back: new THREE.Vector3(), through: false, to: new THREE.Vector3() };
    this.hipYaw = 0; this.torsoYaw = 0; this.headYaw = 0; this.runTurn = 0; this.lobT = 0; this.lobDir = 0;
    this.out = {
      feet: [{ x: 0, z: 0, lift: 0, yaw: 0 }, { x: 0, z: 0, lift: 0, yaw: 0 }],
      hand: new THREE.Vector3(), q: new THREE.Quaternion(), shaft: new THREE.Vector3(), off: new THREE.Vector3(), shift: new THREE.Vector3(), grip: 0,
      eh: new THREE.Vector3(), feh: new THREE.Vector3(), sh: [new THREE.Vector3(), new THREE.Vector3()],
      lunge: { on: false, dir: 0, q: 0, a: 0, s: 0, k: 0, lean: 0, hips: 0, step: 0, t: 0 },
    };
    this.bl = new THREE.Vector3(); this.bv = new THREE.Vector3(); this.vl = new THREE.Vector3(); this.run = new THREE.Vector3();
    this.tw = new THREE.Vector3(); this.tw2 = new THREE.Vector3(); this.tw3 = new THREE.Vector3();
    // (the feet's scratch, so a frame makes no garbage)
    this.want0 = [new THREE.Vector3(), new THREE.Vector3()]; this.land = [new THREE.Vector3(), new THREE.Vector3()];
    this.errs = [0, 0]; this.lungeTo = { x: 0, z: 0 }; this.lastRoot = null;
    // the leap: load (0..1, the legs bending for it), v (its clock: 0 off the
    // ground, 1 down, JUMP_STEP both feet down; -1 none), y (height), s (the
    // side it's hit on: 1 his right), down (seconds since landing), in (how
    // far forward it has carried him), turn (the hips' extra turn), aim (1: hit well
    // crosscourt, -1: well inside-out)
    this.leap = this.out.leap = { load: 0, v: -1, h: JUMP_H, y: 0, s: 1, down: 9, in: 0, turn: 0, aim: 0, hit: -1 };
    this.jp = { x: 0, y: 0, z: 0 };
  }
  // The leap's clock and height this frame. jt: seconds since a jumping
  // shot's contact (-1: none); may: this next ball could be jumped at; will:
  // and he's going to; lt: seconds until he meets it
  leapStep(dt, jt, may, will, lt, s) {
    const J = this.leap, hit = jt >= 0 && !(J.hit >= 0 && jt >= J.hit);
    J.hit = jt;
    if (hit) J.aim = Math.max(-1, Math.min(1, s * Math.atan2(this.bv.x, Math.max(1, this.bv.z)) / JUMP_CROSS));
    if (J.v < 0 || J.v >= 1) {
      if (hit || (will && lt <= JUMP_LEAD && lt > -0.05)) {
        J.v = 0; J.s = s; J.down = 9;
        if (!hit) J.aim = 0;
        J.h = hit ? JUMP_LATE : JUMP_H;
      }
    }
    // the legs bend as the ball drops into range, and straighten to leave the ground
    const bend = may && J.v < 0 && lt > JUMP_LEAD + JUMP_DRIVE ? smooth(clamp01(1 - (lt - JUMP_LEAD - JUMP_DRIVE) / 0.3)) * (will ? 1 : 0.7)
      : may && !will && J.v < 0 ? 0.7 : 0;
    const k = 1 - Math.exp(-dt * (bend < J.load ? (J.v >= 0 ? 15 : 28) : 14));
    J.load += (bend - J.load) * k;
    if (J.v >= 0) {
      // (down JUMP_LAND after contact, whenever contact came)
      const rate = J.v < 1 && jt >= 0 && jt < JUMP_LAND - 0.01 ? Math.min(3.2, Math.max(1.2, (1 - J.v) / (JUMP_LAND - jt))) : 1 / JUMP_T;
      const was = J.v;
      J.v += rate * dt;
      if (was < 1 && J.v >= 1) { J.v = 1; J.down = 0; } else if (J.v >= 1) J.down += dt;
      if (J.v >= JUMP_STEP) J.v = -1;
    } else if (J.down < 9) J.down += dt;
    J.y = leapY(J.v, J.h);
    const flying = J.v >= 0 && J.v < 1;
    J.in = flying ? JUMP_IN * smooth(clamp01((J.v - 0.05) / 0.95)) : J.in * Math.exp(-dt * (J.down > 0.12 ? 7 : 0));
    const turn = flying ? smooth(clamp01((J.v - 0.32) / 0.45)) * (1 + JUMP_AIM * J.aim) : 0;
    J.turn = flying ? Math.max(J.turn, turn) : J.turn * Math.exp(-dt * 9);
    return J;
  }
  // The game's lunge, in his own frame: which way (dir, +1 his left), how
  // long it is (q), how deep in it he is now (k, 0..1: down by the hit, held a
  // moment, up again through the step on), how far his hips turn that way,
  // the time since the hit (t), and how far through the step on he is (s)
  lungeNow(g, p, yaw, inLeap, scale) {
    const O = this.out.lunge, CTg = globalThis.CT;
    const L = CTg && CTg.lungePose && g.time != null && !inLeap ? CTg.lungePose(g, p) : null;
    O.on = !!L && L.h < 1;
    if (!O.on) { O.k = O.lean = O.hips = O.s = O.a = 0; O.t = 0; this.lf.id = null; return O; }
    O.L = L; O.q = L.q; O.a = L.a; O.s = L.s; O.t = L.t; O.step = L.D / scale;
    O.dir = L.side * (Math.cos(yaw) < 0 ? -1 : 1);
    const inn = smooth(L.a);
    // (rising over the front leg, and giving a little as the other foot lands)
    O.k = L.t <= 0 ? inn : Math.max(1 - smooth(clamp01((L.s - 0.12) / 0.5)), 0.45 * swell(L.s, 0.45, 0.72, 0.76, 1) * (1 - L.h));
    O.lean = L.t <= 0 ? inn : 1 - smooth(clamp01((L.s - 0.1) / 0.55));
    O.hips = L.t <= 0 ? inn : 1 - smooth(clamp01((L.s - 0.22) / 0.55));
    return O;
  }
  // The feet through a lunge: true while they're striding (they're put in
  // out.feet), false once they're his own again
  lungeFeet(O, root, yaw, scale, p, out, footYaw, hipY, air) {
    const m = this.lf, F = this.feet;
    if (!O.on || O.s >= 0.74) return false;
    const L = O.L, near = O.dir < 0 ? 0 : 1, f = F[1 - near], bk = F[near];   // (0: his right foot)
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    // a place on the court, from his own frame as he stands at x
    const at = (v, lx, lz, x) => v.set(x + scale * (lx * cy + lz * sy), 0, -p.y + scale * (lz * cy - lx * sy));
    if (m.id !== L.id) { m.id = L.id; m.from.copy(f.w); m.through = false; f.air = bk.air = false; }
    // the far leg strides across, and stays where it lands
    const u = clamp01((L.t + L.dur) / Math.max(0.15, L.dur * 0.94));
    at(m.to, O.dir * (LG_STEP[0] + LG_STEP[1] * O.q), 0.13, L.x);
    f.w.lerpVectors(m.from, m.to, smooth(u));
    // the back foot trails, then comes through behind it and lands outside him
    const w = clamp01((O.s - LG_ON[0]) / (LG_ON[1] - LG_ON[0]));
    if (w > 0) {
      if (!m.through) { m.through = true; m.back.copy(bk.w); }
      at(m.to, O.dir * LG_ON_X, 0.02, L.x + L.side * L.D);
      bk.w.lerpVectors(m.back, m.to, smooth(w));
      bk.w.z += -scale * cy * 0.15 * Math.sin(Math.PI * w);
    }
    // (as far from the hip as a leg reaches at this height)
    const far = Math.sqrt(Math.max(0.1, LEG * LEG - (hipY - 0.095) * (hipY - 0.095))) + 0.06;
    for (let i = 0; i < 2; i++) {
      const e = F[i], back = e === bk, loc = root.worldToLocal(this.tw.copy(e.w));
      const dx = loc.x - out.shift.x, dz = loc.z - out.shift.z, dd = Math.hypot(dx, dz);
      if (dd > far) {
        loc.x = out.shift.x + dx * far / dd; loc.z = out.shift.z + dz * far / dd;
        if (back && !m.through) e.w.copy(root.localToWorld(this.tw2.set(loc.x, 0, loc.z)));
      }
      const of = out.feet[i];
      of.x = loc.x; of.z = loc.z;
      of.lift = air + (back ? 0.05 * O.k * (w > 0 ? 1 - w : 1) + 0.12 * Math.sin(Math.PI * w) : 0.07 * Math.sin(Math.PI * u));
      of.yaw = lerp(footYaw + (i ? 0.12 : -0.12), O.dir * 1.2, O.hips);
    }
    return true;
  }
  // where the ball will be after dt (local frame, local gravity), bouncing
  // once (this.bounced: it does on the way)
  predict(out, p, vel, dt, gl) {
    let y = p.y, vy = vel.y, tt = dt;
    this.bounced = false;
    if (y > 0.04 && y + vy * tt - 0.5 * gl * tt * tt < 0.04) {
      const tb = (vy + Math.sqrt(Math.max(0, vy * vy + 2 * gl * (y - 0.04)))) / gl;
      if (tb > 0 && tb < tt) { vy = -(vy - gl * tb) * 0.72; y = 0.04; tt -= tb; this.bounced = true; }
    }
    return out.set(p.x + vel.x * dt, Math.max(0.05, y + vy * tt - 0.5 * gl * tt * tt), p.z + vel.z * dt);
  }
  // the ball's flight by the game's own physics (CT.stepBall, when it's
  // there): how long until it reaches his contact plane (null: it doesn't),
  // where (into at, world), and whether it bounces on the way
  // (spot: where he'll be by then, if the game can say)
  flight(b, p, at, scale, g, spot) {
    const CTg = globalThis.CT;
    if (!CTg || !CTg.stepBall) return null;
    const c = this.sim || (this.sim = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 } });
    c.pos.x = b.pos.x; c.pos.y = b.pos.y; c.pos.z = b.pos.z; c.vel.x = b.vel.x; c.vel.y = b.vel.y; c.vel.z = b.vel.z;
    c.spin = b.spin || 0; c.side = b.side || 0; c.inFlight = true; c.netted = !!b.netted; c.active = true;
    const fwd = p.fwd || 1;
    let t = 0, bounced = false, plane = fwd * p.y + CONTACT_Z * scale;
    for (let i = 0; i < 160; i++) {
      const ev = CTg.stepBall(c, 1 / 120);
      t += 1 / 120;
      if (ev === 'net') return null;
      if (ev === 'bounce') { if (bounced) return null; bounced = true; }
      if (spot) plane = fwd * CTg.spotIn(g, p, t, spot).y + CONTACT_Z * scale;
      if (fwd * c.pos.y <= plane) { this.bounced = bounced; at.set(c.pos.x, c.pos.z, -c.pos.y); return t; }
    }
    return null;
  }
  // shoulder i (0: the racket's) for a body at hips y, shift sh, turned ty, leaning
  shoulder(out, i, y, sh, ty, lean, bend) {
    EM.makeRotationFromEuler(EU.set(lean, ty, bend, 'YXZ'));
    return out.copy(this.S0[i]).applyMatrix4(EM).add(tv.set(sh.x, y, sh.z));
  }
  // the stroke's pose at contact moved to meet the ball at pc: how far its
  // hand moves (fitH) and how its racket turns (fitQ) there. P0: the
  // table at contact; y, sh: the body then
  // (fitAt, fitD: that hand and racket themselves. reach: out of a bent
  // arm's reach the racket points along the arm at the ball instead)
  fitTo(pc, over, y, sh) {
    const P0 = this.P0, S = this.shoulder(this.tw3, 0, y, sh, P0.sy, P0.lean, P0.bend);
    const h0 = this.tw.copy(P0.h).applyAxisAngle(UPV, P0.sy).add(S);
    const d0 = this.tw2.copy(P0.d).applyAxisAngle(UPV, P0.sy);
    const d = QY.copy(d0);
    if (!over) {
      // (met beside him at the latest, never behind his back)
      pc = this.pcF.set(pc.x, pc.y, Math.max(pc.z, 0.12 * Math.abs(pc.x)));
      // a low ball: racket head dropped; a high one: level
      const c0 = h0.y + d0.y * RL;
      const el = Math.max(-0.9, Math.min(0.45, Math.asin(Math.max(-1, Math.min(1, d0.y))) + (pc.y - c0) * 0.9));
      const hz = Math.hypot(d0.x, d0.z) || 1;
      d.set(d0.x / hz * Math.cos(el), Math.sin(el), d0.z / hz * Math.cos(el));
      this.reachK = smooth(clamp01((pc.distanceTo(S) - this.armR - 0.18) / 0.3));
      if (this.reachK > 0) d.lerp(FD.subVectors(pc, S).normalize(), 0.9 * this.reachK).normalize();
    } else this.reachK = 0;
    const H = QZ.copy(pc).addScaledVector(d, -RL);
    // a ball in close by his feet: the hand stays out in front of him and the
    // racket reaches down from there, never tucked into (or behind) his body
    if (!over && (H.z < HAND_FRONT || Math.hypot(H.x, H.z) < HAND_OUT)) {
      H.z = Math.max(H.z, HAND_FRONT);
      const r = Math.hypot(H.x, H.z);
      if (r < HAND_OUT) { H.x *= HAND_OUT / r; H.z *= HAND_OUT / r; }
      H.y = Math.max(H.y, 0.6);
      d.subVectors(pc, H).normalize();
    }
    this.fitAt.copy(H); this.fitD.copy(d);
    this.fitH.subVectors(H, h0);
    this.fitQ.setFromUnitVectors(d0.normalize(), d);
    // (kept in the chest's frame, so that before and after contact, with the
    // chest turned, the hand moves along with it: in towards the chest, not
    // round behind the body)
    this.fitH.applyAxisAngle(UPV, -P0.sy);
    QF.setFromAxisAngle(UPV, P0.sy);
    this.fitQ.premultiply(QF2.copy(QF).invert()).multiply(QF);
    this.fitOn = true;
  }
  // The racket head never behind his back: one that would be behind the
  // body, inside the shoulders (as a forehand's lag can leave it, the racket
  // trailing back from a hand by the hip), is turned out about the hand to
  // the side the hand is on, just far enough. (side: the stroke's, if the
  // hand is in the middle; 1 his right)
  // (h, q: the racket hand and its turn; yaw, cx, cz: the body's turn and
  // middle; q is changed)
  keepOut(h, q, yaw, cx, cz, side) {
    const c = this.koC, D = this.koD;
    const inside = (phi) => {
      D.set(0, 1, 0).applyQuaternion(q).applyAxisAngle(UPV, phi);
      c.copy(h).addScaledVector(D, HEAD_C);
      if (c.y < 0.55 || c.y > this.koTop) return false;
      c.x -= cx; c.z -= cz; c.applyAxisAngle(UPV, -yaw);
      return c.z < KO_BACK && Math.abs(c.x) < this.koHalf;
    };
    if (!inside(0)) return;
    c.copy(h); c.x -= cx; c.z -= cz;
    const hx = c.applyAxisAngle(UPV, -yaw).x;   // (three.js -x is his right)
    const dir = Math.abs(hx) > 0.05 ? (hx < 0 ? 1 : -1) : side;   // (turning +y swings a racket pointing back to his right)
    if (inside(dir * 1.6)) return;
    let lo = 0, hi = 1.6;
    for (let i = 0; i < 8; i++) { const m = (lo + hi) / 2; if (inside(dir * m)) lo = m; else hi = m; }
    q.premultiply(QF.setFromAxisAngle(UPV, dir * hi));
  }

  // will his next ground stroke be a slice, as far as can be told yet?
  slicing(g, p, plan) {
    if (p.pending && p.pending.input) return p.pending.input.spinDir < 0;
    if (g.control && g.control[p.side] !== 'cpu') return !!p.swipeDown;
    return !!plan && (plan.z < 0.42 || plan.slack < 0.05);   // (as cpuChooseShot, js/game.js)
  }

  // One foot in a leap, from where it left the court (of, planted there; f its
  // place in the world). The front leg's knee drives up as he goes and the
  // back leg pushes off last; then, as his hips turn, the legs split wide,
  // the front one out ahead and the back one trailing out behind the turn,
  // and he lands on that wide base, front foot first.
  leapFoot(of, f, i, root, yaw) {
    const J = this.leap, v = J.v, sh = this.out.shift, back = (J.s > 0) === (i === 0), sd = i ? 1 : -1;
    const y = J.y;
    if (!back && v >= 1) return;   // (down, and planted)
    // (side: out from the middle, fw: ahead, up: off the court with him)
    const wide = smooth(clamp01((v - 0.12) / 0.45));
    let fw, side, up, k;
    if (back) {
      k = smooth(clamp01((v - 0.03) / 0.3));
      side = 0.15 + 0.31 * wide - 0.1 * smooth(clamp01((v - 0.8) / (JUMP_STEP - 0.8)));
      fw = -0.1 - 0.16 * swell(v, 0.1, 0.55, 0.75, JUMP_STEP);
      up = 0.2 * swell(v, 0.14, 0.62, 0.72, JUMP_STEP);
    } else {
      k = smooth(clamp01(v / 0.24));
      side = 0.14 + 0.3 * wide - 0.08 * smooth(clamp01((v - 0.7) / 0.3));
      fw = 0.08 + 0.14 * swell(v, 0, 0.3, 0.4, 0.95);
      up = 0.22 * swell(v, 0, 0.26, 0.36, 0.92);
    }
    // (the legs come round after the hips)
    const turn = yaw * 0.6, cy = Math.cos(turn), sy = Math.sin(turn);
    // (sideways: +x is his left)
    const x = sh.x + sd * side * cy + fw * sy, z = sh.z - sd * side * sy + fw * cy;
    of.x = lerp(of.x, x, k); of.z = lerp(of.z, z, k);
    of.yaw += sd * 0.3 * wide * (1 - smooth(clamp01((v - 0.9) / 0.35)));
    // (the back foot's toes stay down until that leg is straight)
    of.lift = up + (back ? Math.max(0, y - 0.07 * (1 - smooth(clamp01(v / 0.4)))) : y);
    if (back && v < 0.12) of.lift += 0.03;
    // where it comes down is where it's planted
    if (v > 0.9) { f.w.copy(root.localToWorld(this.tw2.set(of.x, 0, of.z))); f.air = false; }
  }

  // blend across from the pose now, over xt seconds (a stroke cut short, or changed)
  cut(xt = XF) { if (this.o.ok) { copyPose(this.from, this.o); this.xf = 1; this.xt = xt; } }
  step(pose, root, info, armLen) {
    const { g, p } = info;
    this.armR = armLen || 0.575;
    // (chasing a lob, the whole player is turned round: see lobT below)
    root.rotation.y += this.lobT;
    const out = this.out, b = g.ball, scale = root.scale.x, yaw = root.rotation.y;
    let dt = this.lastT == null ? 0 : pose.t - this.lastT;
    this.lastT = pose.t;
    if (!(dt > 0 && dt < 0.1)) dt = 0;
    root.updateMatrixWorld();
    // the player's run, in the model's frame
    const v = p.moving ? p.v : 0;
    this.vl.set(p.dirX * v, 0, -p.dirY * v).applyAxisAngle(UPV, -yaw).divideScalar(scale);
    const vl = this.vl, spdN = Math.min(1, v / p.ch.speed);
    // (the same, as his body shows it: he sets off and pulls up over a few
    // frames, though in the game he does it at once)
    const run = this.run.lerp(this.tw.copy(vl).multiplyScalar(scale / (p.ch.speed || 1)), dt > 0 ? 1 - Math.exp(-dt * 13) : 1);
    const spdE = Math.min(1, Math.hypot(run.x, run.z));
    // the ball, in the model's frame
    const bl = this.bl, bv = this.bv;
    let haveBall = false;
    if (b && b.active && b.pos) {
      root.worldToLocal(bl.set(b.pos.x, b.pos.z, -b.pos.y));
      bv.set(b.vel.x, b.vel.z, -b.vel.y).applyAxisAngle(UPV, -yaw).divideScalar(scale);
      haveBall = true;
    }
    const gl = 9.8 / scale;
    // a split step each time the opponent strikes
    if (haveBall && b.lastHitter !== this.lastHitter) {
      if (b.lastHitter != null && b.lastHitter !== p.side && g.phase === 'rally') this.split = 0.3;
      this.lastHitter = b.lastHitter;
      this.locked = false; this.wing = null;
    }
    this.split = Math.max(0, this.split - dt);

    // ---- the ball coming: where and when it'll be met, which side ----
    const swinging = pose.swing >= 0;
    let tta = Infinity;
    // (towards him and how soon as he stands square to the net, however
    // he's turned to chase a lob)
    const c0 = Math.cos(this.lobT), s0 = Math.sin(this.lobT);
    const blz = bl.z * c0 - bl.x * s0, bvz = bv.z * c0 - bv.x * s0;
    let incoming = haveBall && g.phase === 'rally' && b.inFlight && b.lastHitter !== p.side && bvz < -1;
    if (incoming) {
      tta = (blz - CONTACT_Z) / -bvz;
      // a ball that has gone past him (a winner, a miss) isn't chased round
      // behind his back: the racket comes back to the ready position
      if (tta < -0.05) { incoming = false; tta = Infinity; }
    }
    let flown = null;
    // (where he'll be as he meets it: where the game will really have got
    // him by then, not where he'd like to be, or a ball he only just
    // reaches is swung at in the wrong place)
    const CTg = globalThis.CT, spot = CTg && CTg.spotIn && p.tx != null && g.time != null ? this.spot : null;
    if (incoming && tta > 0 && tta < 1.6) {
      // (to the game's physics: drag, spin, the bounce)
      flown = this.flight(b, p, this.tw, scale, g, spot);
      if (flown != null) tta = flown;
    }
    // (the game's own plan for this ball, for the CPU and automove: where
    // he'll be, and which side he'll take it on)
    const plan = p.plan && !p.leaving && p.plan.wing ? p.plan : null;
    if (incoming && tta < 1.2) {
      const fwd = p.fwd || 1, at = this.tw;
      const to = spot || plan;
      if (flown != null && to) this.pc.set(-fwd * (at.x - to.x) / scale, at.y / scale, fwd * (-at.z - to.y) / scale).applyAxisAngle(UPV, -this.lobT);
      else {
        if (flown != null) root.worldToLocal(this.pc.copy(at));
        else this.predict(this.pc, bl, bv, Math.max(0, tta), gl);
        // (relative to where his run is taking him)
        this.pc.addScaledVector(vl, -Math.min(tta, 0.3));
      }
      // forehand or backhand, volley or not: picked as the backswing starts,
      // and changed only by a clear change until the last moment
      if (tta < 0.95 && !this.locked) {
        const wing = plan ? (plan.wing === 'bh' ? -1 : 1) : this.pc.x < 0 ? 1 : -1;   // (three.js -x is his right)
        if (this.wing == null || plan || Math.abs(this.pc.x) > 0.3) this.wing = wing;
        this.over = this.pc.y > (p.ch.overheadZ / scale);
        this.vol = !this.bounced && !(b.bounces > 0);
        if (tta < 0.3) this.locked = true;
      }
    }

    // ---- which stroke, and how far through it ----
    const serving = g.server === p.side && (g.phase === 'preServe' || pose.toss);
    let stk = this.stk, tau = 0;
    const tabOf = (kind) => this.tabs[kind];
    if (swinging) {
      if (!this.wasSwing || !stk || stk.phase === 'post') {
        // struck now: the clock jumps to contact, quickly if the swing was early or late
        const pre = stk && stk.phase === 'pre' ? stk.kind : '';
        let kind = pose.wing;
        if (kind !== 'serve' && kind !== 'oh') {
          kind = kind === 'bh' ? 'bh' : 'fh';
          // (a slice is known for sure by the ball's backspin; a swing that
          // missed goes on as it was getting ready to)
          const hitIt = b && b.lastHitter === p.side;
          if (pre.endsWith('v')) kind += 'v';
          else if (hitIt ? b.spin < 0 : pre === kind + 's') kind += 's';
        }
        let hit = pre ? stk.tau : -0.12;
        const prepared = pre === kind && this.fitOn;
        // (a drive's backswing, struck as a slice, or the other way round:
        // the same ball, met by the other stroke, which takes over at once)
        const turned = !prepared && this.fitOn && pre.slice(0, 2) === kind.slice(0, 2);
        if (pre !== kind) { this.cut(turned ? 0.1 : XF); hit = Math.max(hit, -0.12); }
        stk = this.stk = { kind, tab: tabOf(kind), phase: 'swing', tau: hit, hit, k: 0 };
        if (turned) {
          strokeAt(stk.tab, 0, this.P0);
          this.fitTo(this.pcF.copy(this.pc), false, 0.83 - this.P0.drop + this.P0.air, this.shiftC);
          this.fitHS.copy(this.fitH); this.fitQS.copy(this.fitQ);
        }
        // (and the racket meets the ball where it really is: as it was
        // getting ready for, or if it wasn't, where the ball is now)
        if (!prepared && !turned && haveBall && Math.hypot(bl.x, bl.z) < 2) {
          this.pc.copy(bl);
          strokeAt(stk.tab, 0, this.P0);
          this.fitTo(this.pcF.copy(bl), kind === 'serve' || kind === 'oh', 0.87 - 0.04 - this.P0.drop + this.P0.air, this.shiftC);
        }
      }
      const s28 = pose.swing * SWING_T;
      tau = s28 + Math.min(0, stk.hit) * Math.max(0, 1 - s28 / (stk.kind === 'serve' ? CATCH_UP_SERVE : CATCH_UP));
      stk.tau = tau;
    } else {
      // what the ball (or the serve) wants now
      let kind = null, t = 0;
      if (serving) {
        kind = 'serve';
        const cpu = g.control && g.control[p.side] === 'cpu';
        if (pose.toss && haveBall) {
          // the toss is struck at its top: the clock runs to it. (A person
          // may yet let it go: he waits in the trophy until the finger is on
          // its way, then catches up)
          const x = -bv.y / gl;
          t = Math.min(-0.005, x);
          if (!cpu && x > TROPHY) {
            const was = stk && stk.kind === 'serve' && stk.tau >= TROPHY - 0.05 ? stk.tau : t;
            if (p.pending || p.swiping) t = Math.min(t, was + dt * 2.5);
            else t = Math.min(t, Math.max(was, TROPHY + HOLD * clamp01((x - TROPHY) / (TOSS_LET - TROPHY))));
          }
          // one that has dropped past there is caught
          if (stk && stk.kind === 'catch' && stk.tau >= 0) { kind = 'catch'; t = stk.tau + dt; }
          else if (x > (cpu ? 0.3 : TOSS_LET)) {
            kind = 'catch';
            t = Math.min(0, -(bv.y + Math.sqrt(Math.max(0, bv.y * bv.y + 2 * gl * (bl.y - CATCH_Z / scale)))) / gl);
          }
        } else if (stk && stk.kind === 'catch' && stk.tau < CATCH_END) {
          // (caught: down with the ball, and back to where he tosses from)
          kind = 'catch'; t = Math.max(0, stk.tau + dt);
        } else t = SERVE_SET;
      } else if (incoming && this.wing != null) {
        kind = this.over ? 'oh' : (this.wing > 0 ? 'fh' : 'bh') + (this.vol ? 'v' : '');
        if (tta >= KIND[kind].start) kind = null;
        else if (!this.over && !this.vol) {
          // a slice, as far as anyone can tell before it's struck (a swipe
          // already made, or on its way, down the screen; a ball the CPU can
          // only slice), while there's time to take the racket up for it
          const was = stk && stk.phase === 'pre' && stk.kind.slice(0, 2) === kind ? stk : null;
          if (was && was.tau > SLICE_BY ? was.kind.endsWith('s') : this.slicing(g, p, plan)) kind += 's';
        }
      }
      if (kind && !(stk && stk.phase === 'pre' && stk.kind === kind)) {
        // a new stroke (or a change of side or kind): starting late, its
        // backswing is cut short to reach the ball in time
        if (stk || this.xf > 0) this.cut(kind === 'catch' ? 0.25 : XF);
        const T = KIND[kind].start, t0 = kind === 'serve' || kind === 'catch' ? T : tta;
        stk = this.stk = { kind, tab: tabOf(kind), phase: 'pre', tau: -T, hit: 0, k: t0 < T ? (T - t0) / (t0 * t0) : 0, fresh: true };
      }
      if (kind === 'serve') {
        // (the toss: from standing ready to the ball leaving the hand, quickly;
        // that hand lets go of the racket at once, and isn't dragged along by it)
        if (Math.abs(t - stk.tau) > 0.08 + dt) {
          this.cut(0.13);
          this.from.off.lerp(this.tw.copy(this.from.h).add(this.tw2.set(0, 0.3, 0).applyQuaternion(this.from.q)), this.grip);
          this.from.grip = this.grip = 0;
        }
        tau = stk.tau = t;
      } else if (kind === 'catch') {
        tau = stk.tau = t;
      } else if (kind) {
        const x = Math.max(0, tta), want = Math.min(-0.005, -x - stk.k * x * x);
        // (then the clock runs on, a little faster or slower to keep time
        // with the ball, whose guessed arrival shifts, e.g. as it bounces;
        // never backwards)
        if (stk.fresh) stk.tau = want;
        else stk.tau = Math.min(-0.005, stk.tau + dt * Math.max(0.1, Math.min(3, 1 + (want - stk.tau) / 0.06)));
        stk.fresh = false;
        tau = stk.tau;
      } else if (stk && stk.phase !== 'pre') {
        // after the swing: the follow-through, and back to the ready
        // position (sooner when he runs off)
        stk.phase = 'post';
        stk.tau += dt * (1 + 0.6 * spdN);
        tau = stk.tau;
        if (tau >= KIND[stk.kind].end) stk = this.stk = null;
      } else if (stk) {
        // the ball he was getting ready for isn't coming after all
        this.cut();
        stk = this.stk = null;
      }
    }
    this.wasSwing = swinging;
    const kind = stk ? stk.kind : null, K = kind ? KIND[kind] : null;
    // (letting a toss drop, or with it back in his hand: nothing to reach for)
    const letGo = kind === 'catch';
    out.caught = letGo && tau >= 0;
    if (letGo) this.fitOn = false;
    // the side the racket is on (for the lunge's foot)
    const s = kind ? (kind[0] === 'b' ? -1 : 1) : this.wing != null ? this.wing : 1;

    // a ball he could jump at: he loads his legs for it; and one he's going
    // to jump at (a CPU's plan; a swipe under way, or made already), he
    // leaves the ground for before contact and meets in the air
    let mayJump = false, planJump = false;
    if (stk && stk.phase === 'pre' && incoming && (kind === 'fh' || kind === 'bh' || kind === 'fhs' || kind === 'bhs')) {
      const can = globalThis.CT && globalThis.CT.mayJump, cpu = !g.control || g.control[p.side] === 'cpu', swipe = p.pending && p.pending.input;
      if (cpu) mayJump = planJump = !!(p.plan && p.plan.jump);
      else if (can && kind.length === 2) {
        const at = root.localToWorld(this.tw.copy(this.pc)), jp = this.jp;
        jp.x = at.x; jp.y = -at.z; jp.z = at.y;
        mayJump = can(g, p, kind, jp, swipe);
        planJump = mayJump && !!(swipe || p.swiping);
      }
    }
    const leap = this.leapStep(dt, pose.jump != null && pose.jump >= 0 ? pose.jump : -1, mayJump, planJump, -tau, s);
    const inLeap = leap.v >= 0, aloft = inLeap && leap.v < 1;

    // ---- the fit to the ball, before contact ----
    if (stk && stk.phase === 'pre' && kind !== 'serve' && !letGo && incoming && tta < 1.2) {
      strokeAt(stk.tab, 0, this.P0);
      this.fitTo(this.pc, kind === 'oh', 0.83 - this.P0.drop + this.P0.air + (planJump || aloft ? JUMP_PRE : 0), this.shiftC);
    } else if (stk && stk.phase === 'pre' && kind === 'serve' && pose.toss && haveBall) {
      // (the toss's top)
      strokeAt(stk.tab, 0, this.P0);
      this.fitTo(this.pcF.set(bl.x, bl.y + Math.max(0, bv.y) ** 2 / (2 * gl), bl.z), true, 0.83 - this.P0.drop + this.P0.air, this.shiftC);
    } else if (!stk) this.fitOn = false;
    // (eased: a new ball, or the guess of where it'll be met changing, moves it smoothly)
    // (quicker as it arrives)
    const soon = stk && stk.phase === 'pre' ? smooth(clamp01((tau + 0.16) / 0.12)) : 0;
    const kf = dt <= 0 ? 1 : 1 - Math.exp(-dt * (14 + 45 * soon));
    if (this.fitOn) { this.fitHS.lerp(this.fitH, kf); this.fitQS.slerp(this.fitQ, kf); }
    else { this.fitHS.multiplyScalar(1 - kf); this.fitQS.slerp(QI, kf); }

    // ---- the pose: the stroke's, eased in from (and out to) the ready position ----
    const P = this.P;
    let wS = 0;
    if (stk) {
      strokeAt(stk.tab, tau, P);
      wS = tau < 0 ? smooth(clamp01((tau + K.start) / 0.25)) : 1 - smooth(clamp01((tau - K.end + 0.35) / 0.3));
    }
    // sprinting sideways: the hips (and some of the chest) turn into the run
    const side = Math.abs(vl.x) > 1.4 && spdN > 0.55 && !(stk && wS > 0.3);
    const want = side ? Math.sign(vl.x) * 0.9 * clamp01((Math.abs(vl.x) - 1.4) / 1.5) : 0;
    this.runTurn += (want - this.runTurn) * (1 - Math.exp(-dt * 8));
    // Chasing down a lob that's going over them (the game's ball.lob): they
    // turn their back to the net and sprint, then turn side-on (the racket
    // shoulder back) for the last steps before a smash, or all the way round
    // again in time to play one they let bounce.
    const lobbed = incoming && b.lob && g.phase === 'rally';
    const goingBack = p.ty != null && (p.ty - p.y) * (p.fwd || 1) < -LOB_BACK_FROM;
    let lw = 0;
    if (lobbed && (goingBack || Math.abs(this.lobT) > 0.05)) {
      const smash = plan ? plan.z >= p.ch.overheadZ - 0.15 : !this.bounced;
      // (to smash it, turned the way the smash itself coils, so that the
      // smash takes over from the turn without swinging round)
      if (!this.lobDir) this.lobDir = smash ? (strokeAt(this.tabs.oh, -0.6, this.PL).sy < 0 ? -1 : 1) : (bl.x < 0 ? 1 : -1) * LOB_SIDE_SIGN;
      // (for the last steps before a smash, side-on, done turning by the time
      // the smash starts getting ready; that hands over to its own coil)
      const k = smash ? smooth(clamp01((tta - LOB_SIDE_AT) / 0.3)) : 1;
      lw = this.lobDir * lerp(LOB_SIDE_ON * (1 - wS), LOB_TURN_BACK, k) * (smash ? 1 : smooth(clamp01((tta - 0.3) / 0.4)));
    } else if (Math.abs(this.lobT) < 0.05) this.lobDir = 0;
    this.lobT += (lw - this.lobT) * (dt > 0 ? 1 - Math.exp(-dt * 7) : 1);
    // the ready position (also running)
    const rdy = this.rdy;
    readyAt(spdE, pose.t, pose.stride != null ? pose.stride : pose.t * 9, A0);
    A0.h.y += 0.1;
    rdy.h.copy(A0.h); quatOf(rdy.q, A0.d, A0.n);
    rdy.ty = this.runTurn * 0.5; rdy.hy = this.runTurn * 0.75; rdy.crouch = 0; rdy.lean = 0; rdy.bend = 0; rdy.air = 0;
    rdy.grip = spdN < 0.3 ? 1 : 0;
    set(rdy.off, -0.42, 1.0 + Math.sin(pose.t * 4) * 0.02, 0.2);
    rdy.eh.copy(EH_R); rdy.feh.copy(EH_L);
    const cur = this.cur;
    copyPose(cur, rdy);
    if (stk) {
      cur.ty = lerp(rdy.ty, P.sy, wS); cur.hy = lerp(rdy.hy, P.hy, wS);
      cur.crouch = P.drop / 1.3 * wS; cur.lean = P.lean * wS; cur.bend = P.bend * wS; cur.air = P.air * wS;
      cur.grip = lerp(rdy.grip, P.grip, wS);
    }
    // (blending across from a stroke cut short)
    this.xf = Math.max(0, this.xf - dt / (this.xt || XF));
    const xu = this.xf > 0 ? smooth(this.xf) : 0;
    // (in a leap the shoulders turn through a little more, the hips a lot)
    const ty = lerp(cur.ty, this.from.ty, xu) + leap.s * JUMP_CHEST * leap.turn;

    // ---- the lunge: a ball beyond reach pulls the body (and that foot) towards it ----
    const LG = this.lungeNow(g, p, yaw, inLeap, scale);
    out.shift.set(0, 0, 0);
    const sunk = lerp(cur.crouch, this.from.crouch, xu);   // (the stroke's own crouch)
    let lungeTo = null, low = 0;
    const tauNear = stk && tau > -0.5 && tau < 0.15 && kind !== 'serve' && !letGo && !inLeap;
    if (tauNear) {
      const px = this.pc.x, pz = this.pc.z, dd = Math.hypot(px, pz);
      // (and bending lower for a low one)
      low = Math.max(0, Math.min(0.07, (0.7 - this.pc.y) * 0.2));
      if (dd > 0.8 && dd < 2.6 && kind !== 'oh') {
        const k = Math.min(0.32, dd - 0.8) / dd;
        out.shift.set(px * k, 0, pz * k * 0.5);
        low += Math.min(0.12, (dd - 0.8) * 0.12);
        lungeTo = this.lungeTo;
        lungeTo.x = px * Math.min(1, 0.85 / dd); lungeTo.z = pz * Math.min(1, 0.85 / dd);
      }
    }
    if (LG.on) {
      const c = 1 - smooth(clamp01(LG.s / 0.8));
      if (LG.t > 0) out.shift.multiplyScalar(c);
      const x = (LG_SHIFT[0] + LG_SHIFT[1] * LG.q) * LG.lean;
      if (Math.abs(out.shift.x) < x) out.shift.x = LG.dir * x;
      low = Math.max(low * (LG.t > 0 ? c : 1), (LG_LOW[0] + LG_LOW[1] * LG.q) * LG.k);
    }
    // (eased, so the body leans into a lunge instead of jumping there)
    this.shiftS.lerp(out.shift, dt <= 0 ? 1 : 1 - Math.exp(-dt * (LG.on ? 20 : 10)));
    out.shift.copy(this.shiftS);
    out.shift.z += leap.in;
    this.lowS += (low - this.lowS) * (dt <= 0 ? 1 : 1 - Math.exp(-dt * (LG.on ? 24 : 14)));
    let crouch = sunk + this.lowS;
    if (LG.on) crouch = Math.min(crouch, Math.max(sunk, 0.26));

    // ---- a leap: the legs bend, straighten to drive him up, and give as he lands ----
    const give = leap.down < 0.5 ? swell(leap.down, -0.02, 0.09, 0.1, 0.42) : 0;
    const push = aloft ? swell(leap.v, 0, 0.14, 0.18, 0.4) : 0;   // (up on his toes, legs straight)
    crouch += JUMP_LOAD * leap.load + 0.12 * give - 0.03 * push;
    const air = lerp(cur.air, this.from.air, xu) + leap.y;

    // ---- the body: hips, turn, lean; and the shoulders from them ----
    const hipY = 0.87 - 0.04 * (1 - spdE) - crouch * 1.3 + air;
    const lean = lerp(cur.lean, this.from.lean, xu), bend = lerp(cur.bend, this.from.bend, xu);
    // (leaping he leans in over the ball he's hitting, then towards where he'll land)
    // (lunging he leans out over the front leg: that way, in the chest's turned frame)
    const over = LG_LEAN * LG.lean;
    const pitch = over * LG.dir * Math.sin(ty) + 0.14 * spdE * run.z + 0.08 * crouch + lean + (aloft ? 0.16 * swell(leap.v, 0.3, 0.7, 0.8, 1) : 0) + 0.12 * give;
    const roll = -over * LG.dir * Math.cos(ty) + 0.1 * spdE * run.x + bend - (aloft ? leap.s * 0.12 * swell(leap.v, 0.25, 0.65, 0.75, 1) : 0);
    const SR = this.shoulder(out.sh[0], 0, hipY, out.shift, ty, pitch, roll);
    const SL = this.shoulder(out.sh[1], 1, hipY, out.shift, ty, pitch, roll);
    // The arm has to get to the ball: as far as it's out of its reach from
    // this shoulder, the whole body goes out after it, there by the time
    // it's met. (worked out until then, and let go of after)
    {
      const reaching = stk && this.fitOn && kind !== 'serve' && kind !== 'oh' && !inLeap;
      let w = 0;
      if (reaching) {
        if (stk.phase === 'pre' || tau < 0.012) {
          const to = this.tw.subVectors(this.fitAt, SR), h = Math.hypot(to.x, to.z) || 1, A = this.armR * 0.985;
          const more = Math.max(0, Math.min(0.8, h - Math.sqrt(Math.max(0.02, A * A - to.y * to.y))));
          this.ex.set(to.x / h * more, 0, to.z / h * more);
        }
        w = tau < 0 ? smooth(clamp01((tau + 0.42) / 0.36)) : LG.on ? 1 - smooth(clamp01(LG.s / 0.8)) : 1 - smooth(clamp01((tau - 0.05) / 0.35));
      } else this.ex.set(0, 0, 0);
      this.shiftC.copy(out.shift).add(this.ex);
      const near = reaching && tau > -0.07 && tau < 0.02;
      // (a ball that got past him is let go of gradually, not all at once)
      this.exS.lerp(this.tw.copy(this.ex).multiplyScalar(w), dt <= 0 ? 1 : 1 - Math.exp(-dt * (near ? 90 : reaching ? 22 : 6)));
      out.shift.add(this.exS); SR.add(this.exS); SL.add(this.exS);
    }

    // ---- the arms ----
    if (stk) {
      // the stroke's hands, from the shoulders, turned with the chest; moved
      // to meet the ball: fully from just before contact to just after, less
      // and less further from it
      const wf = tau < 0 ? smooth(clamp01((tau + 0.5) / 0.44)) : 1 - smooth(clamp01((tau - 0.04) / 0.32));
      const H = this.tw.copy(P.h).addScaledVector(this.fitHS, wf).applyAxisAngle(UPV, ty).add(SR);
      const D = this.tw2.copy(P.d), Nn = this.tw3.copy(P.n);
      if (wf > 0) { QF.copy(QI).slerp(this.fitQS, wf); D.applyQuaternion(QF); Nn.applyQuaternion(QF); }
      D.applyAxisAngle(UPV, ty); Nn.applyAxisAngle(UPV, ty);
      cur.h.lerpVectors(rdy.h, H, wS);
      quatOf(QF, D, Nn); cur.q.slerpQuaternions(rdy.q, QF, wS);
      cur.grip *= 1 - this.reachK * wS;   // (at full stretch, one hand)
      cur.off.lerpVectors(rdy.off, this.tw.copy(P.f).applyAxisAngle(UPV, ty).add(SL), wS);
      cur.eh.lerpVectors(rdy.eh, this.tw.copy(P.e).applyAxisAngle(UPV, ty), wS);
      cur.feh.lerpVectors(rdy.feh, this.tw.copy(P.fe).applyAxisAngle(UPV, ty), wS);
    }
    const o = blendPose(this.o, cur, this.from, xu);
    o.ok = true;
    // (and for the last moment before the ball and the first after it, the
    // hand and racket are exactly where they have to be to meet it)
    if (stk && this.fitOn && kind !== 'serve' && !letGo) {
      const wc = tau < 0 ? smooth(clamp01((tau + 0.11) / 0.09)) : 1 - smooth(clamp01(tau / 0.08));
      if (wc > 0) {
        o.h.lerp(this.fitAt, wc);
        QF.setFromUnitVectors(this.tw.set(0, 1, 0).applyQuaternion(o.q), this.fitD).multiply(o.q);
        o.q.slerp(QF, wc);
      }
    }
    this.koSide = kind === 'serve' || kind === 'oh' || letGo ? 0 : kind ? s : this.wing || 1;
    if (this.koSide) this.keepOut(o.h, o.q, o.ty, this.out.shift.x, this.out.shift.z, this.koSide);
    o.ty = ty - leap.s * JUMP_CHEST * leap.turn; o.crouch = sunk; o.air = air - leap.y; o.lean = lean; o.bend = bend;
    out.hand.copy(o.h);
    out.q.copy(o.q);
    out.shaft.set(0, 1, 0).applyQuaternion(o.q);
    out.off.copy(o.off);
    out.eh.copy(o.eh); out.feh.copy(o.feh);
    out.offOnRacket = false;
    this.grip += (o.grip - this.grip) * (dt <= 0 ? 1 : 1 - Math.exp(-dt * 30));
    out.grip = this.grip;

    // ---- the turn ----
    this.torsoYaw = ty;
    this.hipYaw = lerp(o.hy, LG.dir * LG_HIPS, 0.85 * LG.hips) + leap.s * JUMP_HIPS * leap.turn;
    // the feet turn less than the hips (an open stance), the knees between
    const stanceK = stk ? lerp(1, K.stance, wS) : 1;
    const stanceYaw = this.hipYaw * stanceK, footYaw = this.hipYaw * lerp(1, 0.6, stk ? wS : 0);
    // the head keeps the ball in view
    let hy = this.torsoYaw * 0.3;
    if (haveBall) hy = Math.max(this.torsoYaw - 1.1, Math.min(this.torsoYaw + 1.1, Math.atan2(bl.x, Math.max(0.3, bl.z))));
    this.headYaw += (hy - this.headYaw) * (1 - Math.exp(-dt * 10));

    // ---- the feet ----
    const cy = Math.cos(stanceYaw), sy = Math.sin(stanceYaw);
    const stance = 0.17 + crouch * 0.6 + (this.split > 0 ? 0.06 : 0);
    const spdW = v;
    // Running forwards: long strides, each foot landing ahead of the body and
    // pushing off behind it. Backwards and sideways: short quick steps.
    const vlen = Math.hypot(vl.x, vl.z);
    const fwdness = vlen > 0.2 ? clamp01(vl.z / vlen) : 0;
    // (a sprinting tennis player takes about 3.5-4 steps a second; the stride
    // grows with speed to match, and the back heel lifts to reach it)
    const stride = Math.min(1.15, Math.max(0.3, spdW / 3.8 / scale));
    const reachAhead = fwdness * stride * 0.2;
    const ux = vlen > 0.2 ? vl.x / vlen : 0, uz = vlen > 0.2 ? vl.z / vlen : 0;
    const want0 = this.want0, land = this.land;
    for (let i = 0; i < 2; i++) {
      const sd = i ? -1 : 1;   // 0: right foot, 1: left
      let x = out.shift.x - sd * stance * cy + vl.x * 0.04 * (1 - fwdness), z = out.shift.z + sd * stance * sy + vl.z * 0.04 * (1 - fwdness) + (i ? 0.03 : -0.03);
      if (lungeTo && (s > 0) === (i === 0)) { x = lungeTo.x; z = lungeTo.z; }
      root.localToWorld(want0[i].set(x, 0, z));
      root.localToWorld(land[i].set(x + ux * reachAhead, 0, z + uz * reachAhead));
    }
    const F = this.feet;
    // a jump in place (a new point, or a reposition): the feet come along at once
    const rp = root.position;
    const jumped = this.lastRoot && Math.hypot(rp.x - this.lastRoot.x, rp.z - this.lastRoot.z) > 0.5;
    this.lastRoot = (this.lastRoot || new THREE.Vector3()).copy(rp);
    if (!this.ready || jumped || F[0].w.distanceTo(want0[0]) > 1.6 * scale || F[1].w.distanceTo(want0[1]) > 1.6 * scale) {
      for (let i = 0; i < 2; i++) { F[i].w.copy(want0[i]); F[i].air = false; }
      this.ready = true;
    }
    const striding = this.lungeFeet(LG, root, yaw, scale, p, out, footYaw, hipY, air);
    // the split step: both feet off the ground together, landing wider
    if (!striding && this.split > 0.29 && !F[0].air && !F[1].air) {
      for (let i = 0; i < 2; i++) { const f = F[i]; f.air = true; f.t = 0; f.dur = 0.24; f.h = 0.05; f.from.copy(f.w); f.to.copy(land[i]); }
    }
    const short = Math.max(0.145, 0.25 - spdW * 0.022);
    const long = spdW > 0.5 ? Math.max(0.13, Math.min(0.32, stride * scale / spdW * 0.9)) : short;
    const dur = lerp(short, long, fwdness), h = Math.min(0.13, 0.05 + spdW * 0.016);
    const errs = this.errs;
    for (let i = 0; i < 2; i++) errs[i] = Math.hypot(F[i].w.x - want0[i].x, F[i].w.z - want0[i].z) / scale;
    // (sideways and backwards: quick shuffle steps, about 7 a second at full speed)
    const thr = spdW > 0.3 ? lerp(Math.max(0.04, spdW / 7 / scale * 0.45), stride * 0.5, fwdness) : 0.1;
    const nAir = (F[0].air ? 1 : 0) + (F[1].air ? 1 : 0), inAir = F[0].air ? F[0] : F[1];
    const canStart = !inLeap && !striding && (nAir === 0 || (nAir === 1 && inAir.t > lerp(0.8, 0.35, fwdness) && spdW > 1.5));
    if (canStart) {
      const i = errs[0] >= errs[1] ? 0 : 1;
      const f = F[i];
      // (running, a foot lifts only once the body is over the other one, so
      // both feet are never out in front of it)
      const o2 = F[1 - i], ol = root.worldToLocal(this.tw.copy(o2.w));
      const otherAhead = spdW > 1 && fwdness > 0.4 && !o2.air && ((ol.x - out.shift.x) * ux + (ol.z - out.shift.z) * uz) > 0.06;
      if (!f.air && errs[i] > thr && !otherAhead) { f.air = true; f.t = 0; f.dur = dur; f.h = h; f.from.copy(f.w); f.to.copy(land[i]); }
    }
    for (let i = 0; i < 2 && !striding; i++) {
      const f = F[i];
      let lift = 0;
      if (f.air) {
        f.t = Math.min(1, f.t + dt / f.dur);
        // (aimed where it was going when it lifted, and steered only so fast
        // towards a new spot, e.g. a lunge, so it never jumps mid-step)
        this.tw2.subVectors(land[i], f.to);
        const mv = this.tw2.length(), cap = (spdW + 4) * dt;
        f.to.addScaledVector(this.tw2, mv > cap ? cap / mv : 1);
        f.w.lerpVectors(f.from, f.to, smooth(f.t));
        lift = f.h * Math.sin(Math.PI * f.t);
        if (f.t >= 1) f.air = false;
      }
      const loc = root.worldToLocal(this.tw.copy(f.w));
      // never further from the hips than the leg can reach: a foot left
      // behind is dragged along rather than stretching the leg
      const dx = loc.x - out.shift.x, dz = loc.z - out.shift.z, dd = Math.hypot(dx, dz), MAXR = 0.64;
      // the back foot pushes off its toes: the heel rises the further behind it is
      if (!f.air) lift += fwdness * Math.max(0, -(dx * ux + dz * uz) - 0.28) * 0.5;
      if (dd > MAXR) {
        loc.x = out.shift.x + dx * MAXR / dd; loc.z = out.shift.z + dz * MAXR / dd;
        f.w.copy(root.localToWorld(this.tw2.set(loc.x, 0, loc.z)));
        if (f.air) f.from.copy(f.w);
      }
      const of = out.feet[i];
      of.x = loc.x; of.z = loc.z; of.lift = lift + air; of.yaw = footYaw + (i ? 0.12 : -0.12);
      if (inLeap) this.leapFoot(of, f, i, root, footYaw);
    }

    // ---- the hips ----
    const stepAir = (F[0].air ? Math.sin(Math.PI * F[0].t) : 0) + (F[1].air ? Math.sin(Math.PI * F[1].t) : 0);
    const hop = this.split > 0 ? 0.05 * Math.sin(Math.PI * (1 - this.split / 0.3)) : 0;
    out.hipY = hipY + stepAir * 0.025 * spdE + hop - 0.04 * clamp01(run.z);
    out.crouch = crouch;
    out.air = air;
    out.pitch = pitch; out.roll = roll;
    out.spd = spdE;
    out.runRx = -run.x;
    out.runFw = run.z;
    out.torsoYaw = this.torsoYaw; out.hipYaw = this.hipYaw; out.headYaw = this.headYaw;
    out.kneeYaw = (this.hipYaw + footYaw) / 2;
    return out;
  }
}

// Two-bone joint: from a to c with bone lengths l1, l2, bending towards hint.
export function joint3(out, a, c, l1, l2, hint) {
  const dir = tv.subVectors(c, a);
  let d = dir.length() || 1e-4;
  dir.divideScalar(d);
  d = Math.min(d, l1 + l2 - 1e-3);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  tw.copy(hint).addScaledVector(dir, -hint.dot(dir));
  if (tw.lengthSq() < 1e-6) tw.set(0, -1, 0);
  tw.normalize();
  return out.copy(a).addScaledVector(dir, along).addScaledVector(tw, h);
}

// ---------------- the rigs ----------------
// One player's pose this frame as joints, for the sculpted models
// (js/people3d.js) to lay their bones along.

// The Octopus: its mantle (body), the points down the middle of each
// tentacle (legs, arms), where it looks, and the racket
export class OctopusRig {
  constructor(root) {
    this.root = root;
    this.body = new THREE.Group();
    this.look = 0; this.blink = 1; this.grip = 0;
    this.racket = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
    const pts = () => Array.from({ length: OctopusRig.N }, () => new THREE.Vector3());
    // six to walk on, two arms (the racket's first)
    this.legs = [-2.75, -1.75, -0.6, 0.6, 1.75, 2.75].map((az, i) => ({ az, i, pts: pts() }));
    this.arms = [1, -1].map((s) => ({ s, pts: pts() }));
    // (his strokes: a flat forehand, a two-handed backhand; his
    // shoulders, from where Motion puts the hips, on the mantle)
    this.mo = new Motion(1.37, 'octopus', [L(0.24, 0.34, 0.02), L(-0.24, 0.34, 0.02)]);
    this.mo.koTop = 2.0; this.mo.koHalf = 0.66;
    this.shaft = new THREE.Vector3();
    this.palm = new THREE.Vector3();   // his free hand (the ball in it before a serve)
    this.caught = false;   // (a toss he let go is back in it)
    this.sh = [new THREE.Vector3(), new THREE.Vector3()];
  }

  // pose: render.js playerPose
  step(pose, info) {
    const { body, sh } = this;
    // the stroke, the racket meeting the real ball and the turn come from
    // Motion (above), as for the Philosopher; his tentacles keep their own walk
    const M = this.mo.step(pose, this.root, info || STILL, REACH);
    this.caught = M.caught;
    const t = pose.t, spd = pose.speed || 0, st = pose.stride != null ? pose.stride : t * 9;
    const crouch = M.crouch;
    this.grip = M.grip;   // how far his free tentacle holds the racket too

    // the mantle hops once a step and squashes as it lands
    const hop = spd * 0.07 * Math.abs(Math.sin(st));
    // (and for a leap: it flattens as the tentacles bend under it, stretches
    // as they fling it up, and flattens again as it lands)
    const J = M.leap, v1 = J.v, up1 = v1 >= 0 && v1 < 1;
    const spring = 0.13 * J.load - (up1 ? 0.13 * swell(v1, 0, 0.14, 0.18, 0.6) : 0) + (J.down < 0.6 ? 0.15 * swell(J.down, -0.03, 0.07, 0.08, 0.3) - 0.04 * swell(J.down, 0.24, 0.34, 0.36, 0.55) : 0);
    const sq = Math.sin(t * 2.2) * 0.02 * (1 - spd) + spd * 0.05 * Math.cos(2 * st) + spring;
    // (a lunge: the mantle low, out over the tentacles reaching for the ball)
    const LG = M.lunge, lk = LG.on ? LG.k : 0;
    const bottom = 0.95 - crouch * 0.8 - 0.1 * lk + hop * (1 - lk) + M.air;
    body.position.set(M.shift.x, bottom, M.shift.z);
    body.scale.set(1 + sq, 1 - sq, 1 + sq);
    // (leaping, it leans well over towards where it'll land)
    const tip = up1 ? swell(v1, 0.2, 0.6, 0.7, 1) : 0;
    body.rotation.set(0.16 * M.runFw + 0.05 * crouch + M.pitch * 0.5 + 0.08 * tip, M.torsoYaw * 0.7 + J.s * 0.25 * J.turn, -0.16 * M.runRx * (1 - lk) + M.roll * 0.5 - J.s * 0.1 * tip, 'YXZ');
    if (LG.on) {
      const yb = body.rotation.y, over = 0.3 * LG.lean;
      body.rotation.x += over * LG.dir * Math.sin(yb); body.rotation.z -= over * LG.dir * Math.cos(yb);
    }
    body.updateMatrix();
    // eyes look where he's heading, and blink
    const look = Math.max(-0.18, Math.min(0.18, -M.runRx * 0.18 + Math.sin(t * 0.7) * 0.04));
    this.look = look;
    this.blink = t % 4.3 < 0.12 ? 0.25 : 1;

    // six walking tentacles; alternate ones step together
    for (const L6 of this.legs) {
      const { az, i } = L6;
      const ph = st + (i % 2) * Math.PI + az * 0.3;
      const walk = LG.on && LG.s < 1 ? 0.15 : 1;   // (in a lunge they stride instead, below)
      let lift = walk * spd * 0.16 * Math.max(0, Math.sin(ph)) + M.air;
      const swayK = walk * 0.26 * Math.cos(ph);
      const wave = Math.sin(t * 2.4 + i * 1.1) * 0.04 * (1 - spd * 0.5);
      let ox = Math.sin(az), oz = Math.cos(az);
      // base on the mantle's rim (moves with it)
      a.set(ox * 0.19, 0.02, oz * 0.19 * 0.9).applyMatrix4(body.matrix);
      let reach = 0.7 + wave + crouch * 0.6, slack = 1, kx = 0, kz = 0;
      if (v1 >= 0) {
        // a leap: the tentacles on the side he hits from push off last, trail
        // under him together, swinging round after his turn, then kick up
        // behind; the others lead, and reach out to land first
        const q = clamp01(0.5 - 0.35 * J.s * ox - 0.3 * oz);   // (0: leads, 1: last)
        const off1 = smooth(clamp01((v1 - 0.12 * q) / 0.24)), on1 = smooth(clamp01((v1 - 0.66 - 0.3 * q) / 0.3));
        const h = off1 * (1 - on1);
        const turn = az + (body.rotation.y - J.s * 0.5 * swell(v1, 0.15, 0.45, 0.5, 0.95)) * h;
        ox = Math.sin(turn); oz = Math.cos(turn);
        reach = lerp(reach, 0.34, h);
        slack = 1 - 0.75 * h;
        const kick = 0.24 * (1 - q) * swell(v1, 0, 0.3, 0.36, 0.8) - 0.55 * q * swell(v1, 0.25, 0.68, 0.72, JUMP_STEP);
        kx = Math.sin(J.s * J.turn) * kick; kz = Math.cos(J.s * J.turn) * kick;
        // (a tip leaves the court only once its tentacle is pulled straight)
        lift += (lerp(0.02, 0.12, 1 - q) * h + Math.abs(kick) * (kick > 0 ? 0.9 : 0.75)) - Math.min(M.air, 0.1) * (1 - off1);
      }
      if (LG.on && LG.s < 1) {
        // a lunge: the tentacles on that side stride out to the ball, the
        // others are left trailing; after the hit those come through, high,
        // for one more step on, and the front ones gather in as he gets there
        const c = ox * LG.dir, lead = smooth(clamp01(c + 0.15)), trail = smooth(clamp01(0.15 - c));
        const out1 = smooth(LG.a), on = LG.step * (1 - (1 - LG.s) * (1 - LG.s));
        const w1 = smooth(clamp01((LG.s - 0.04 - 0.1 * (i % 2)) / 0.55)), w2 = smooth(clamp01((LG.s - 0.42 - 0.08 * (i % 2)) / 0.5));
        const front = lerp(LG_REACH[0] * out1 - on, 0, w2), back = lerp(-LG_REACH[1] * out1 - on, 0, w1);
        kx += LG.dir * (LG.t <= 0 ? lead * LG_REACH[0] * out1 - trail * LG_REACH[1] * out1 : lead * front + trail * back);
        lift += lead * (0.12 * Math.sin(Math.PI * LG.a) * (LG.t <= 0 ? 1 : 0) + 0.1 * Math.sin(Math.PI * w2)) + trail * 0.26 * Math.sin(Math.PI * w1);
      }
      // feet trail and reach along the run (three.js x is the model's left)
      d.set(ox * reach - M.runRx * swayK + kx, lift, oz * reach + M.runFw * swayK + kz + J.in);
      b.set(a.x + ox * 0.32 * slack, a.y - 0.08 - 0.2 * (1 - slack), a.z + oz * 0.32 * slack);
      cc.set(d.x + ox * 0.06 - kx * 0.3, 0.32 + lift * lerp(0.95, 0.5, slack), d.z + oz * 0.06 - kz * 0.3);
      const P = L6.pts, N = P.length;
      for (let k = 0; k < N - 2; k++) cubicPt(P[k], a, b, cc, d, k / (N - 3));
      // the tip flicks outwards along the ground
      P[N - 2].set(d.x + ox * 0.07, d.y + 0.012, d.z + oz * 0.07);
      P[N - 1].set(d.x + ox * 0.11, d.y + 0.05 + Math.abs(wave) * 0.4, d.z + oz * 0.11);
    }

    // shoulders turn with the mantle
    sh[0].set(-0.24, 0.22, 0.02).applyMatrix4(body.matrix);
    sh[1].set(0.24, 0.22, 0.02).applyMatrix4(body.matrix);
    // the racket where the stroke has it, within a tentacle's reach
    const R = A0.h, off = out;
    v.subVectors(M.hand, sh[0]);
    R.copy(sh[0]).addScaledVector(v, Math.min(1, REACH / (v.length() || 1)));
    // (still never behind his back, with the mantle turned less than a chest)
    const { racket } = this, q = racket.quaternion.copy(M.q);
    if (this.mo.koSide) this.mo.keepOut(R, q, body.rotation.y, 0, 0, this.mo.koSide);
    const shaft = this.shaft.set(0, 1, 0).applyQuaternion(q);
    // the free tentacle balances, points, tosses; or holds the racket too
    off.copy(M.off);
    if (M.grip > 0.001) off.lerp(v.copy(R).addScaledVector(shaft, 0.3), M.grip);
    tentacleArm(this.arms[0].pts, sh[0], R, OUT_R);
    tentacleArm(this.arms[1].pts, sh[1], off, OUT_L);
    this.palm.copy(off);
    racket.position.copy(R).addScaledVector(shaft, -0.04);
  }
}
OctopusRig.N = 12;
const REACH = 1.25;   // a tentacle arm reaches further than a human one
const OUT_R = new THREE.Vector3(-1, 0, 0.3).normalize(), OUT_L = new THREE.Vector3(1, 0, 0.3).normalize();
const a = new THREE.Vector3(), b = new THREE.Vector3(), cc = new THREE.Vector3(), d = new THREE.Vector3(), v = new THREE.Vector3(), w = new THREE.Vector3(), out = new THREE.Vector3();

// An arm tentacle from the shoulder to the hand, sagging under its own weight
function tentacleArm(pts, from, to, outward) {
  const N = pts.length;
  a.copy(from);
  d.copy(to);
  const len = a.distanceTo(d);
  b.copy(from).add(v.copy(outward).multiplyScalar(0.18)).add(w.set(0, -0.12, 0));
  cc.copy(to).add(w.set(0, -0.12 - len * 0.12, 0)).add(v.copy(outward).multiplyScalar(0.08));
  for (let i = 0; i < N; i++) cubicPt(pts[i], a, b, cc, d, i / (N - 1));
}

// The Philosopher: his trunk from the hips up (body), his head's turn, and
// the joints of both legs and both arms (his right first)
export class PhilosopherRig {
  // sx, sy, sz: his shoulders, from the hips, in the trunk's frame
  constructor(root, sx = 0.2, sy = 0.55, sz = 0) {
    this.root = root;
    this.body = new THREE.Group();
    this.head = 0; this.blink = 1;
    this.S0 = [L(sx, sy, sz), L(-sx, sy, sz)];
    const V3 = () => new THREE.Vector3();
    this.legs = [1, -1].map((s) => ({ s, hip: V3(), knee: V3(), foot: V3(), hint: V3(), yaw: 0, lift: 0 }));
    this.arms = [1, -1].map((s) => ({ s, shoulder: V3(), elbow: V3(), hand: V3(), hint: V3() }));
    this.palm = this.arms[1].hand;   // his free hand (the ball in it before a serve)
    this.caught = false;   // (a toss he let go is back in it)
    // (his strokes: a big, high forehand, a one-handed backhand)
    this.mo = new Motion(SHOULDER_PH, 'philosopher', this.S0);
  }

  step(pose, info) {
    const { body, legs, arms } = this, t = pose.t;
    // (with no match to read, e.g. a menu: standing still, no ball)
    const M = this.M = this.mo.step(pose, this.root, info || STILL, ARM);
    this.caught = M.caught;
    const spd = M.spd;
    body.position.set(M.shift.x + Math.sin(t * 1.6) * 0.008 * (1 - spd), M.hipY, M.shift.z);
    body.rotation.set(M.pitch, M.torsoYaw, M.roll, 'YXZ');
    body.updateMatrix();
    this.head = M.headYaw - M.torsoYaw;
    this.blink = (t + 1.7) % 3.9 < 0.12 ? 0.3 : 1;

    // legs: two bones from the hips (turned with the pelvis) to the planted feet
    for (let i = 0; i < 2; i++) {
      const l = legs[i], side = l.s, cy = Math.cos(M.hipYaw), sy = Math.sin(M.hipYaw), f = M.feet[i];
      l.hip.set(body.position.x - side * 0.1 * cy, M.hipY - 0.02, body.position.z + side * 0.1 * sy);
      l.foot.set(f.x, ANKLE + f.lift, f.z);
      l.lift = f.lift;
      l.yaw = f.yaw - side * 0.12;
      // knee straight forward, between the way the hips and the feet face
      // (barely out at all, so it never bows sideways, e.g. backpedalling,
      // seen from the front)
      const ky = M.kneeYaw;
      l.hint.set(Math.sin(ky) - side * 0.06 * Math.cos(ky), 0.15, Math.cos(ky) + side * 0.06 * Math.sin(ky));
      joint3(l.knee, l.hip, l.foot, THIGH, SHIN, l.hint);
    }

    // the racket arm reaches for the racket's handle; the free arm balances,
    // or holds the racket too; elbows bent the way the stroke has them
    const [R, O] = arms;
    for (let i = 0; i < 2; i++) arms[i].shoulder.copy(this.S0[i]).applyMatrix4(body.matrix);
    v.subVectors(M.hand, R.shoulder);
    R.hand.copy(R.shoulder).addScaledVector(v, Math.min(1, ARM / (v.length() || 1)));
    O.hand.copy(M.off);
    if (M.grip > 0.001) O.hand.lerp(v.copy(R.hand).addScaledVector(M.shaft, 0.3), M.grip);
    v.subVectors(O.hand, O.shoulder);
    O.hand.copy(O.shoulder).addScaledVector(v, Math.min(1, FREE / (v.length() || 1)));
    R.hint.copy(M.eh); O.hint.copy(M.feh);
    for (const h of arms) joint3(h.elbow, h.shoulder, h.hand, UARM, FARM, h.hint);
    return M;
  }
}
const ARM = 0.575, FREE = 0.655 /* (to the open hand's palm: past the wrist, so the arm can be straight) */, UARM = 0.3, FARM = 0.29, THIGH = 0.44, SHIN = 0.42, ANKLE = 0.075;
