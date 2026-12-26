// How the 3D players move (Settings > 3D players, js/people3d.js): from the same pose the flat cards are drawn from
// (render.js playerPose) to joints in space, each frame. Walk cycle, ready
// position, backswing, ground strokes, serve and smash.
// Nothing here draws, or feeds back into the game.
import * as THREE from 'three';

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp01 = (x) => Math.max(0, Math.min(1, x));
const easeOut = (x) => 1 - (1 - x) * (1 - x);
export const smooth = (x) => x * x * (3 - 2 * x);

// Local frame of the model: rx to its right, up, fw towards the net.
// three.js: +z is forward, so its right hand is -x.
export const L = (rx, up, fw) => new THREE.Vector3(-rx, up, fw);
export const set = (v, rx, up, fw) => v.set(-rx, up, fw);

function cubicPt(out, a, b, c, d, t) {
  const u = 1 - t;
  return out.set(0, 0, 0).addScaledVector(a, u * u * u).addScaledVector(b, 3 * u * u * t).addScaledVector(c, 3 * u * t * t).addScaledVector(d, t * t * t);
}

// ---------------- the stroke, in 3D ----------------
// Where the racket hand is (h), the way the shaft points from it (d) and the
// way the strings face (n), at progress e (0..1) of a stroke, in the model's
// local frame before the shoulders turn. s = 1 for the right side.
const K_SERVE = [
  // e, hand (rx, up, fw), shaft, the way the strings face
  [0.0, [0.25, 1.10, 0.25], [0.15, 0.3, 1.0], [-1, 0, 0.15]],      // set: racket out in front
  [0.3, [0.36, 1.70, -0.10], [0.3, 0.85, -0.45], [-1, 0, 0]],     // trophy: racket head up behind his head
  [0.5, [0.20, 2.45, 0.22], [0.0, 1.0, 0.3], [0, 0.15, 1]],       // contact, high up
  [0.75, [0.0, 1.55, 0.62], [-0.3, -0.35, 1.0], [0, 0.15, 1]],
  [1.0, [-0.38, 0.98, 0.28], [-0.6, -0.8, 0.15], [0, 0.15, 1]],
];
const tv = new THREE.Vector3(), tw = new THREE.Vector3();
function serveAt(e, out) {
  let i = 0;
  while (i < K_SERVE.length - 2 && e > K_SERVE[i + 1][0]) i++;
  const [e0, h0, d0, n0] = K_SERVE[i], [e1, h1, d1, n1] = K_SERVE[i + 1];
  const u = smooth(clamp01((e - e0) / (e1 - e0)));
  set(out.h, lerp(h0[0], h1[0], u), lerp(h0[1], h1[1], u), lerp(h0[2], h1[2], u));
  set(out.d, lerp(d0[0], d1[0], u), lerp(d0[1], d1[1], u), lerp(d0[2], d1[2], u)).normalize();
  set(out.n, lerp(n0[0], n1[0], u), lerp(n0[1], n1[1], u), lerp(n0[2], n1[2], u));
  return out;
}
function groundAt(s, e, out) {
  const phi = lerp(2.3, -1.6, e);                      // round the body: back, beside, across
  const rad = 0.6 + 0.14 * Math.sin(e * Math.PI);
  const up = 0.82 + 0.85 * e * e;                       // low through the ball, high finish
  const sx = Math.sin(phi), cz = Math.cos(phi);
  set(out.h, s * sx * rad, up, cz * rad);
  // radial (outwards), and the way the hand is moving (phi falling)
  set(tv, s * sx, 0, cz);
  set(tw, -s * cz, 0, sx);
  const k = lerp(-0.9, 0.7, e), lift = lerp(-0.35, 1.7, e * e);
  out.d.copy(tv).addScaledVector(tw, k).add(tw.set(0, lift, 0)).normalize();
  set(out.n, -s * cz, 0.1, sx);
  return out;
}
function readyAt(spd, t, st, out) {
  const bob = Math.sin(t * 6) * 0.03 * (1 - spd) + Math.sin(st) * 0.07 * spd;
  set(out.h, 0.36, 0.98 + bob - 0.05 * spd, 0.45);
  set(out.d, -0.45, lerp(0.85, 0.5, spd), 0.5).normalize();
  set(out.n, 1, 0, 0.2);
  return out;
}
const mk = () => ({ h: new THREE.Vector3(), d: new THREE.Vector3(), n: new THREE.Vector3() });
const A0 = mk(), A1 = mk();

// ---------------- 3D-only movement ----------------
// What the flat sprites can't do: feet that stay planted on the court and
// step (side shuffles, crossovers when sprinting, a split step as the
// opponent hits, a lunge to a wide ball), the whole body turning side-on
// for the backswing and unwinding through the ball, and the racket meeting
// the real ball where it is, not on a fixed arc. All in the model's own
// frame (three.js units, before its 1.15 scale); the feet are kept in
// world space so they don't slide.
const SHOULDER_PH = 1.42;   // shoulder height of the Philosopher at rest
const UPV = new THREE.Vector3(0, 1, 0);
const CONTACT_Z = 0.42;     // where a ground stroke is met, in front of the body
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
const mkPose = () => ({ h: new THREE.Vector3(), q: new THREE.Quaternion() });
const poseFrom = (P, A) => { P.h.copy(A.h); quatOf(P.q, A.d, A.n); return P; };
const blendPose = (out, a, b, u) => { out.h.lerpVectors(a.h, b.h, u); out.q.slerpQuaternions(a.q, b.q, u); return out; };

class Motion {
  // twoHanded: both hands stay on the racket through a backhand; otherwise
  // the free hand holds the throat on the backswing and lets go to swing
  constructor(shoulderY, twoHanded = false) {
    this.shY = shoulderY;
    this.twoHanded = twoHanded;
    this.grip = 0; this.shiftS = new THREE.Vector3();
    this.feet = [0, 1].map(() => ({ w: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), air: false, t: 0, dur: 0.2, h: 0.08 }));
    this.ready = false;
    this.lastHitter = null; this.split = 0;
    this.wing = null; this.over = false; this.locked = false; this.wingW = 1;
    this.wasSwing = false;
    this.contact = mkPose(); this.back = mkPose(); this.finish = mkPose(); this.cur = mkPose(); this.tmpP = mkPose(); this.rdy = mkPose();
    this.lastT = null;
    this.pc = new THREE.Vector3(); this.pcF = new THREE.Vector3();
    this.hipYaw = 0; this.torsoYaw = 0; this.headYaw = 0; this.runTurn = 0;
    this.out = {
      feet: [{ x: 0, z: 0, lift: 0, yaw: 0 }, { x: 0, z: 0, lift: 0, yaw: 0 }],
      hand: new THREE.Vector3(), q: new THREE.Quaternion(), shaft: new THREE.Vector3(), off: new THREE.Vector3(), shift: new THREE.Vector3(), grip: 0,
    };
    this.bl = new THREE.Vector3(); this.bv = new THREE.Vector3(); this.vl = new THREE.Vector3();
    this.tw = new THREE.Vector3(); this.tw2 = new THREE.Vector3();
    // (the feet's scratch, so a frame makes no garbage)
    this.want0 = [new THREE.Vector3(), new THREE.Vector3()]; this.land = [new THREE.Vector3(), new THREE.Vector3()];
    this.errs = [0, 0]; this.lungeTo = { x: 0, z: 0 }; this.lastRoot = null;
  }
  // where the ball will be after dt (local frame, local gravity), bouncing once
  predict(out, p, vel, dt, gl) {
    let y = p.y, vy = vel.y, tt = dt;
    if (y > 0.04 && y + vy * tt - 0.5 * gl * tt * tt < 0.04) {
      const tb = (vy + Math.sqrt(Math.max(0, vy * vy + 2 * gl * (y - 0.04)))) / gl;
      if (tb > 0 && tb < tt) { vy = -(vy - gl * tb) * 0.72; y = 0.04; tt -= tb; }
    }
    return out.set(p.x + vel.x * dt, Math.max(0.05, y + vy * tt - 0.5 * gl * tt * tt), p.z + vel.z * dt);
  }
  // the racket held so its head meets point pc (a ground stroke, or overhead)
  contactAt(P, pc, over, s) {
    const d = this.tw, n = this.tw2;
    // (met beside him at the latest, never behind his back)
    if (!over) pc = this.pcF.set(pc.x, pc.y, Math.max(pc.z, 0.12 * Math.abs(pc.x)));
    if (over) d.set(0, 1, 0.3);
    else {
      d.set(pc.x, 0, pc.z);
      if (d.lengthSq() < 1e-4) d.set(-s, 0, 0.3);
      d.normalize();
      // a low ball: racket head dropped; a high one: level
      d.y = Math.max(-0.75, Math.min(0.35, (pc.y - 1.0) * 0.9));
    }
    d.normalize();
    n.set(0, 0.05, 1);
    P.h.copy(pc).addScaledVector(d, -0.57);
    // a ball in close by his feet: the hand stays out in front of him and the
    // racket reaches down from there, never tucked into (or behind) his body
    if (!over && (P.h.z < HAND_FRONT || Math.hypot(P.h.x, P.h.z) < HAND_OUT)) {
      P.h.z = Math.max(P.h.z, HAND_FRONT);
      const r = Math.hypot(P.h.x, P.h.z);
      if (r < HAND_OUT) { P.h.x *= HAND_OUT / r; P.h.z *= HAND_OUT / r; }
      P.h.y = Math.max(P.h.y, 0.6);
      d.subVectors(pc, P.h).normalize();
    }
    quatOf(P.q, d, n);
    return P;
  }
  step(pose, root, info, armLen) {
    const { g, p } = info;
    const out = this.out, b = g.ball, scale = root.scale.x, yaw = root.rotation.y;
    let dt = this.lastT == null ? 0 : pose.t - this.lastT;
    this.lastT = pose.t;
    if (!(dt > 0 && dt < 0.1)) dt = 0;
    root.updateMatrixWorld();
    // the player's run, in the model's frame
    const v = p.moving ? p.v : 0;
    this.vl.set(p.dirX * v, 0, -p.dirY * v).applyAxisAngle(UPV, -yaw).divideScalar(scale);
    const vl = this.vl, spdN = Math.min(1, v / p.ch.speed);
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

    // ---- the stroke ----
    const swinging = pose.swing >= 0;
    const e = swinging ? easeOut(Math.min(1, pose.swing)) : 0;
    let tta = Infinity;
    let incoming = haveBall && g.phase === 'rally' && b.inFlight && b.lastHitter !== p.side && bv.z < -1;
    if (incoming) {
      tta = (bl.z - CONTACT_Z) / -bv.z;
      // a ball that has gone past him (a winner, a miss) isn't chased round
      // behind his back: the racket comes back to the ready position
      if (tta < -0.05) { incoming = false; tta = Infinity; }
    }
    if (incoming) {
      if (tta < 1.2) {
        this.predict(this.pc, bl, bv, Math.max(0, tta), gl);
        // (relative to where his run is taking him)
        this.pc.addScaledVector(vl, -Math.min(tta, 0.3));
        // forehand or backhand: picked as the backswing starts, and changed
        // only by a clear change of side until the last moment
        if (tta < 0.8 && !this.locked) {
          const wing = this.pc.x < 0 ? 1 : -1;   // (three.js -x is his right)
          if (this.wing == null || Math.abs(this.pc.x) > 0.15) this.wing = wing;
          this.over = this.pc.y > (p.ch.overheadZ / scale);
          if (tta < 0.3) this.locked = true;
        }
      }
    }
    let s = this.wing != null ? this.wing : pose.prepWing === 'bh' ? -1 : 1;
    if (swinging && pose.wing) s = pose.wing === 'bh' ? -1 : 1;
    const serve = swinging ? pose.wing === 'serve' : !!pose.toss;
    // (the toss goes back to the trophy, not to a ground stroke's backswing
    // with the racket down behind his hips)
    const over = swinging ? (pose.wing === 'oh' || pose.wing === 'serve') : serve || (this.over && this.wing != null);
    // (an overhead is hit on his racket side whichever side the ball is: he
    // turns side-on as for a serve, never the other way with the racket behind him)
    if (over) s = 1;
    // (eased from one side to the other, so a change of wing in the backswing
    // brings the racket round in front of him, never across behind his back)
    this.wingW += (s - this.wingW) * (dt <= 0 ? 1 : 1 - Math.exp(-dt * 12));
    let coil = 0, crouch = 0, offOnRacket = false, grip = 0;
    const bhGround = s < 0 && !over && !serve;
    const cur = this.cur;
    readyAt(spdN, pose.t, pose.stride != null ? pose.stride : pose.t * 9, A0);
    A0.h.y += 0.1;
    poseFrom(this.rdy, A0);
    if (over) { serveAt(0.3, A1); poseFrom(this.back, A1); serveAt(1, A1); poseFrom(this.finish, A1); }
    else { groundAt(s, 0, A1); poseFrom(this.back, A1); groundAt(s, 1, A1); poseFrom(this.finish, A1); }
    if (swinging) {
      if (!this.wasSwing) {
        // met now: the follow-through starts from the real ball
        if (haveBall && Math.hypot(bl.x, bl.z) < 1.8) this.contactAt(this.contact, bl, over, s);
        else if (this.wing == null) { (over ? serveAt(0.5, A1) : groundAt(s, 0.35, A1)); poseFrom(this.contact, A1); }
      }
      if (over) blendPose(cur, this.contact, this.finish, e);
      else {
        // (through the ball out in front of him on the way to the finish: one
        // turn from the contact straight to the finish is near a half turn,
        // and could go the other way round, the racket swinging behind him)
        groundAt(s, 0.55, A1); poseFrom(this.tmpP, A1);
        if (e < 0.4) blendPose(cur, this.contact, this.tmpP, e / 0.4);
        else blendPose(cur, this.tmpP, this.finish, (e - 0.4) / 0.6);
      }
      if (bhGround && this.twoHanded) grip = 1;
      coil = over ? 0.6 * (1 - e) - 0.3 * e : -0.7 * e;
      crouch = over ? 0.04 * Math.sin(e * Math.PI) : 0.07 * Math.sin(e * Math.PI) + 0.05 * (1 - e);
    } else if (pose.toss) {
      // the toss: racket drops back to the trophy as the ball climbs
      serveAt(0, A1); poseFrom(this.tmpP, A1);
      const u = haveBall ? smooth(clamp01((bl.y - 1.3) / 1.1)) : 0;
      blendPose(cur, this.tmpP, this.back, u);
      // and whips up to the ball in the last moment as it falls
      if (haveBall && bv.y < 0) {
        const ct = 2.35, tt = (bl.y - ct) / -bv.y;
        if (tt < 0.16) {
          this.pc.set(bl.x, ct, bl.z);
          this.contactAt(this.contact, this.pc, true, 1);
          blendPose(cur, this.back, this.contact, smooth(clamp01(1 - tt / 0.16)));
        }
      }
      coil = 0.6 * u; crouch = 0.12 * u;
    } else if (incoming && tta < 0.8) {
      this.contactAt(this.contact, this.pc, over, s);
      if (tta > 0.24) {
        let q = smooth(clamp01((0.8 - tta) / 0.42));
        if (!over && this.wingW * s < 0.999) {
          // changing wing: back towards the ready position, then out the other side
          const ws = this.wingW;
          groundAt(ws < 0 ? -1 : 1, 0, A1); poseFrom(this.back, A1);
          if (ws * s < 0) s = -s;
          q *= smooth(Math.abs(ws));
        }
        blendPose(cur, this.rdy, this.back, q);
        cur.h.y += 0.15 * Math.sin(q * Math.PI);   // the loop of the backswing
        if (s < 0 && !over && !serve) grip = 1;   // the free hand takes the racket back by its throat
        coil = q; crouch = 0.08 * q;
      } else {
        const u = smooth(clamp01(1 - Math.max(0, tta) / 0.24));
        blendPose(cur, this.back, this.contact, u);
        if (!over) cur.h.y -= 0.12 * Math.sin(u * Math.PI);   // low to high
        if (bhGround) grip = this.twoHanded ? 1 : 1 - smooth(clamp01(u * 2.5));   // one hand: let go and swing
        coil = 1 - u; crouch = 0.08 + 0.02 * u;
      }
    } else {
      cur.h.copy(this.rdy.h); cur.q.copy(this.rdy.q);
      offOnRacket = spdN < 0.3;
    }
    this.wasSwing = swinging;
    // eased towards (quick in the stroke itself), so a change of wing or a
    // new ball never snaps the racket round
    const sm = this.sm || (this.sm = { h: cur.h.clone(), q: cur.q.clone() });
    const k = dt <= 0 ? 1 : 1 - Math.exp(-dt * (swinging || (incoming && tta < 0.24) || pose.toss ? 60 : 16));
    sm.h.lerp(cur.h, k); sm.q.slerp(cur.q, k);
    out.hand.copy(sm.h);
    out.q.copy(sm.q);
    out.shaft.set(0, 1, 0).applyQuaternion(sm.q);
    out.offOnRacket = offOnRacket;
    this.grip += (grip - this.grip) * (dt <= 0 ? 1 : 1 - Math.exp(-dt * 25));
    out.grip = this.grip;
    // the free hand: points at the ball on the backswing, balances, tosses
    if (pose.toss) set(out.off, -0.1, 2.05, 0.25);
    else if (swinging && over) { const u = clamp01(e * 1.8); set(out.off, -lerp(0.1, 0.2, u), lerp(2.0, 1.0, u), lerp(0.3, 0.25, u)); }
    else if (swinging) {
      if (s > 0) set(out.off, lerp(-0.2, -0.45, e), lerp(1.2, 1.05, e), lerp(0.45, -0.1, e));
      // (a one-handed backhand: the free arm goes back the other way, the
      // chest staying side-on; a two-hander's is on the racket anyway)
      else set(out.off, lerp(-0.42, -0.5, e), lerp(1.12, 1.18, e), lerp(-0.12, -0.38, e));
    } else if (incoming && tta < 0.8) {
      const q = clamp01((0.8 - tta) / 0.42);
      set(this.tw, -0.4, 1.0, 0.2); set(out.off, s > 0 ? -0.15 : 0.1, 1.2, s > 0 ? 0.55 : 0.4);
      out.off.lerpVectors(this.tw, out.off, q);
      if (bhGround && tta < 0.24) set(out.off, -0.42, 1.12, -0.12);
    } else set(out.off, -0.42, 1.0 + Math.sin(pose.t * 4) * 0.02, 0.2);

    // a lunge: a ball beyond reach pulls the body (and that foot) towards it
    out.shift.set(0, 0, 0);
    let lungeTo = null;
    if ((incoming && tta < 0.5) || (swinging && e < 0.4)) {
      const px = incoming ? this.pc.x : bl.x, pz = incoming ? this.pc.z : bl.z, dd = Math.hypot(px, pz);
      // (and bending lower for a low one)
      crouch += Math.max(0, Math.min(0.07, (0.7 - (incoming ? this.pc.y : bl.y)) * 0.2));
      if (dd > 0.8 && dd < 2.6) {
        const k = Math.min(0.32, dd - 0.8) / dd;
        out.shift.set(px * k, 0, pz * k * 0.5);
        crouch += Math.min(0.12, (dd - 0.8) * 0.12);
        lungeTo = this.lungeTo;
        lungeTo.x = px * Math.min(1, 0.85 / dd); lungeTo.z = pz * Math.min(1, 0.85 / dd);
      }
    }

    // (eased, so the body leans into a lunge instead of jumping there)
    this.shiftS.lerp(out.shift, dt <= 0 ? 1 : 1 - Math.exp(-dt * 10));
    out.shift.copy(this.shiftS);

    // ---- the turn ----
    // sprinting sideways: the hips (and some of the chest) turn into the run
    const side = Math.abs(vl.x) > 1.4 && spdN > 0.55 && !(incoming && tta < 0.5) && !swinging;
    const want = side ? Math.sign(vl.x) * 0.9 * clamp01((Math.abs(vl.x) - 1.4) / 1.5) : 0;
    this.runTurn += (want - this.runTurn) * (1 - Math.exp(-dt * 8));
    const torso = -s * coil * (over ? 0.9 : 1.15) + this.runTurn * 0.5;
    this.torsoYaw += (torso - this.torsoYaw) * (1 - Math.exp(-dt * 18));
    this.hipYaw = this.torsoYaw * 0.5 + this.runTurn * 0.5;
    // the head keeps the ball in view
    let hy = this.torsoYaw * 0.3;
    if (haveBall) hy = Math.max(this.torsoYaw - 1.1, Math.min(this.torsoYaw + 1.1, Math.atan2(bl.x, Math.max(0.3, bl.z))));
    this.headYaw += (hy - this.headYaw) * (1 - Math.exp(-dt * 10));

    // ---- the feet ----
    const cy = Math.cos(this.hipYaw), sy = Math.sin(this.hipYaw);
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
      if (lungeTo && ((s > 0) === (i === 0))) { x = lungeTo.x; z = lungeTo.z; }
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
    // the split step: both feet off the ground together, landing wider
    if (this.split > 0.29 && !F[0].air && !F[1].air) {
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
    const canStart = nAir === 0 || (nAir === 1 && inAir.t > lerp(0.8, 0.35, fwdness) && spdW > 1.5);
    if (canStart) {
      const i = errs[0] >= errs[1] ? 0 : 1;
      const f = F[i];
      // (running, a foot lifts only once the body is over the other one, so
      // both feet are never out in front of it)
      const o = F[1 - i], ol = root.worldToLocal(this.tw.copy(o.w));
      const otherAhead = spdW > 1 && fwdness > 0.4 && !o.air && ((ol.x - out.shift.x) * ux + (ol.z - out.shift.z) * uz) > 0.06;
      if (!f.air && errs[i] > thr && !otherAhead) { f.air = true; f.t = 0; f.dur = dur; f.h = h; f.from.copy(f.w); f.to.copy(land[i]); }
    }
    for (let i = 0; i < 2; i++) {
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
      const o = out.feet[i];
      o.x = loc.x; o.z = loc.z; o.lift = lift; o.yaw = this.hipYaw + (i ? 0.12 : -0.12);
    }

    // ---- the hips ----
    const air = (F[0].air ? Math.sin(Math.PI * F[0].t) : 0) + (F[1].air ? Math.sin(Math.PI * F[1].t) : 0);
    const hop = this.split > 0 ? 0.05 * Math.sin(Math.PI * (1 - this.split / 0.3)) : 0;
    out.hipY = 0.87 - 0.04 * (1 - spdN) - crouch * 1.3 + air * 0.025 * spdN + hop - 0.04 * fwdness * spdN;
    out.crouch = crouch;
    out.spd = spdN;
    out.runRx = -vl.x / (p.ch.speed / scale || 1);
    out.runFw = vl.z / (p.ch.speed / scale || 1);
    out.torsoYaw = this.torsoYaw; out.hipYaw = this.hipYaw; out.headYaw = this.headYaw;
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
    this.mo = new Motion(1.37, true);   // a two-handed backhand
    this.sh = [new THREE.Vector3(), new THREE.Vector3()];
  }

  // pose: render.js playerPose; dir: running direction in the local frame (rx, fw)
  step(pose, dirRx, dirFw, info) {
    const { body, sh } = this;
    // the racket meeting the real ball and the turn come from Motion
    // (above), as for the Philosopher; his tentacles keep their own walk
    const M = info ? this.mo.step(pose, this.root, info, REACH) : null;
    const t = pose.t, spd = pose.speed || 0, st = pose.stride != null ? pose.stride : t * 9;
    const swinging = pose.swing >= 0;
    const e = swinging ? easeOut(Math.min(1, pose.swing)) : 0;
    const over = swinging && (pose.wing === 'serve' || pose.wing === 'oh');
    const s = swinging ? (pose.wing === 'bh' ? -1 : 1) : pose.prepWing === 'bh' ? -1 : 1;
    const prep = !swinging && !pose.toss ? clamp01(pose.prep || 0) : 0;
    // crouch and coil, as the drawing's swingState
    let crouch = 0, coil = 0;
    if (swinging && !over) { crouch = 0.08 * Math.sin(e * Math.PI); coil = Math.cos(e * Math.PI); }
    else if (swinging) crouch = e < 0.3 ? lerp(0.02, -0.05, e / 0.3) : lerp(-0.05, 0.05, (e - 0.3) / 0.7);
    else if (pose.toss) { crouch = 0.08; coil = 0.3; }
    else if (prep > 0) { crouch = 0.06 * prep; coil = easeOut(prep); }
    if (M) crouch = M.crouch;
    this.grip = M ? M.grip : 0;   // how far his free tentacle holds the racket too

    // the mantle hops once a step and squashes as it lands
    const hop = spd * 0.07 * Math.abs(Math.sin(st));
    const sq = Math.sin(t * 2.2) * 0.02 * (1 - spd) + spd * 0.05 * Math.cos(2 * st);
    const bottom = 0.95 - crouch * 0.8 + hop;
    body.position.set(0, bottom, 0);
    body.scale.set(1 + sq, 1 - sq, 1 + sq);
    body.rotation.set(0.16 * spd * dirFw + 0.05 * crouch, M ? M.torsoYaw * 0.55 : -s * coil * 0.45, -0.16 * spd * dirRx, 'YXZ');
    body.updateMatrix();
    // eyes look where he's heading, and blink
    const look = Math.max(-0.18, Math.min(0.18, -dirRx * spd * 0.18 + Math.sin(t * 0.7) * 0.04));
    this.look = look;
    this.blink = t % 4.3 < 0.12 ? 0.25 : 1;

    // six walking tentacles; alternate ones step together
    for (const L6 of this.legs) {
      const { az, i } = L6;
      const ph = st + (i % 2) * Math.PI + az * 0.3;
      const lift = spd * 0.16 * Math.max(0, Math.sin(ph));
      const swayK = spd * 0.26 * Math.cos(ph);
      const wave = Math.sin(t * 2.4 + i * 1.1) * 0.04 * (1 - spd * 0.5);
      const ox = Math.sin(az), oz = Math.cos(az);
      // base on the mantle's rim (moves with it)
      a.set(ox * 0.19, 0.02, oz * 0.19 * 0.9).applyMatrix4(body.matrix);
      const reach = 0.7 + wave + crouch * 0.6;
      // feet trail and reach along the run (three.js x is the model's left)
      d.set(ox * reach - dirRx * swayK, lift, oz * reach + dirFw * swayK);
      b.set(a.x + ox * 0.32, a.y - 0.08, a.z + oz * 0.32);
      cc.set(d.x + ox * 0.06, 0.32 + lift * 0.5, d.z + oz * 0.06);
      const P = L6.pts, N = P.length;
      for (let k = 0; k < N - 2; k++) cubicPt(P[k], a, b, cc, d, k / (N - 3));
      // the tip flicks outwards along the ground
      P[N - 2].set(d.x + ox * 0.07, d.y + 0.012, d.z + oz * 0.07);
      P[N - 1].set(d.x + ox * 0.11, d.y + 0.05 + Math.abs(wave) * 0.4, d.z + oz * 0.11);
    }

    // racket hand and its racket
    const R = A0;
    if (swinging && over) serveAt(pose.wing === 'oh' ? 0.15 + 0.85 * e : e, R);
    else if (swinging) groundAt(s, e, R);
    else if (pose.toss) { serveAt(0, R); R.h.y += Math.sin(t * 5) * 0.015; }
    else {
      readyAt(spd, t, st, R);
      if (prep > 0) {
        groundAt(s, 0, A1);
        const qq = easeOut(prep);
        R.h.lerp(A1.h, qq); R.h.y += 0.22 * Math.sin(qq * Math.PI);
        R.d.lerp(A1.d, qq).normalize(); R.n.lerp(A1.n, qq);
      }
    }
    // the free arm: balances, points at the ball, tosses
    const off = out;
    if (pose.toss) set(off, -0.1, 2.0 + Math.sin(t * 5) * 0.02, 0.28);
    else if (swinging && over) { const u = clamp01(e * 1.8); set(off, -lerp(0.1, 0.2, u), lerp(2.0, 1.0, u), lerp(0.3, 0.25, u)); }
    else if (swinging) {
      if (s > 0) set(off, lerp(-0.2, -0.5, e), lerp(1.15, 1.0, e), lerp(0.5, -0.15, e));
      else set(off, lerp(0.05, 0.45, e), lerp(1.15, 1.2, e), lerp(0.35, -0.25, e));
    } else {
      set(off, -0.48 - 0.05 * spd, 0.92 + Math.sin(t * 4) * 0.03 - Math.sin(st) * 0.08 * spd, 0.12);
      if (prep > 0) { set(v, s > 0 ? -0.15 : 0.1, 1.15, s > 0 ? 0.55 : 0.4); off.lerp(v, prep); }
    }
    // shoulders turn with the mantle
    sh[0].set(-0.24, 0.22, 0.02).applyMatrix4(body.matrix);
    sh[1].set(0.24, 0.22, 0.02).applyMatrix4(body.matrix);
    if (M) {
      // the racket where the stroke meets the ball, within a tentacle's reach
      v.subVectors(M.hand, sh[0]);
      R.h.copy(sh[0]).addScaledVector(v, Math.min(1, REACH / (v.length() || 1)));
      if (!M.offOnRacket) off.copy(M.off);
      // (two hands on the backhand)
      if (M.grip > 0.001) off.lerp(v.copy(R.h).addScaledVector(M.shaft, 0.3), M.grip);
    }
    tentacleArm(this.arms[0].pts, sh[0], R.h, OUT_R);
    tentacleArm(this.arms[1].pts, sh[1], off, OUT_L);
    const { racket } = this;
    if (M) {
      racket.quaternion.copy(M.q);
      racket.position.copy(R.h).addScaledVector(M.shaft, -0.04);
      return;
    }
    // the racket: handle in the hand, shaft along d, strings facing n
    Y.copy(R.d).normalize();
    Z.copy(R.n).addScaledVector(Y, -R.n.dot(Y));
    if (Z.lengthSq() < 1e-4) Z.set(0, 0, 1).addScaledVector(Y, -Y.z);
    Z.normalize();
    X.crossVectors(Y, Z);
    m4.makeBasis(X, Y, Z);
    racket.quaternion.setFromRotationMatrix(m4);
    racket.position.copy(R.h).addScaledVector(Y, -0.04);
  }
}
OctopusRig.N = 12;
const REACH = 1.25;   // a tentacle arm reaches further than a human one
const OUT_R = new THREE.Vector3(-1, 0, 0.3).normalize(), OUT_L = new THREE.Vector3(1, 0, 0.3).normalize();
const a = new THREE.Vector3(), b = new THREE.Vector3(), cc = new THREE.Vector3(), d = new THREE.Vector3(), v = new THREE.Vector3(), w = new THREE.Vector3(), out = new THREE.Vector3();
const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), m4 = new THREE.Matrix4();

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
    this.arms = [1, -1].map((s) => ({ s, shoulder: V3(), elbow: V3(), hand: V3() }));
    this.mo = new Motion(SHOULDER_PH);
  }

  step(pose, info) {
    const { body, legs, arms } = this, t = pose.t;
    // (with no match to read, e.g. a menu: standing still, no ball)
    const M = this.M = this.mo.step(pose, this.root, info || STILL, ARM);
    const spd = M.spd;
    body.position.set(M.shift.x + Math.sin(t * 1.6) * 0.008 * (1 - spd), M.hipY, M.shift.z);
    body.rotation.set(0.14 * spd * M.runFw + 0.08 * M.crouch, M.torsoYaw, -0.1 * spd * M.runRx, 'YXZ');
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
      // knee straight forward, the way the hips face (barely out at all, so
      // it never bows sideways, e.g. backpedalling, seen from the front)
      l.hint.set(Math.sin(M.hipYaw) - side * 0.06 * Math.cos(M.hipYaw), 0.15, Math.cos(M.hipYaw) + side * 0.06 * Math.sin(M.hipYaw));
      joint3(l.knee, l.hip, l.foot, THIGH, SHIN, l.hint);
    }

    // the racket arm reaches for the racket's handle; the free arm balances
    const [R, O] = arms;
    for (let i = 0; i < 2; i++) arms[i].shoulder.copy(this.S0[i]).applyMatrix4(body.matrix);
    v.subVectors(M.hand, R.shoulder);
    R.hand.copy(R.shoulder).addScaledVector(v, Math.min(1, ARM / (v.length() || 1)));
    O.hand.copy(M.off);
    if (M.offOnRacket) O.hand.copy(R.hand).addScaledVector(M.shaft, 0.3);
    else if (M.grip > 0.001) O.hand.lerp(v.copy(R.hand).addScaledVector(M.shaft, 0.3), M.grip);
    v.subVectors(O.hand, O.shoulder);
    O.hand.copy(O.shoulder).addScaledVector(v, Math.min(1, ARM / (v.length() || 1)));
    for (const h of arms) joint3(h.elbow, h.shoulder, h.hand, UARM, FARM, set(w, h.s * 0.6, -1, -0.2));
    return M;
  }
}
const ARM = 0.575, UARM = 0.3, FARM = 0.29, THIGH = 0.44, SHIN = 0.42, ANKLE = 0.075;
