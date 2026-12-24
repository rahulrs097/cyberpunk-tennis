// Settings > 3D models > Photorealistic: the Philosopher and the Octopus as sculpted
// models (models/players, made by tools/players), lit by the rooftop's own
// lamps (js/real3d.js). One skinned model each: its bones are laid along the
// same joints the neon shapes are drawn from (js/rig3d.js), so both looks
// move alike. Nothing here feeds back into the game.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildRacket } from './chars3d.js';
import { litMat } from './real3d.js';
import { OctopusRig, PhilosopherRig, clamp01, joint3, set } from './rig3d.js';

const DIR = 'models/players/';
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();

// ---------------- loading ----------------
const kits = {};   // id -> { geo: { part: geometry }, bones: [name, at], inverses, tex }
let loading = null;
export const personReady = (id) => !!kits[id];
export function loadPeople() {
  if (!loading) loading = Promise.all(Object.keys(FILES).map(loadKit)).catch(() => { setTimeout(() => { loading = null; }, 10000); });   // (no network: tried again a little later)
  return loading;
}
const FILES = { philosopher: { skin: 'philosopher-skin.jpg', hair: 'hair.png' }, octopus: { grain: 'octopus-grain.png' } };

async function loadKit(id) {
  if (kits[id]) return;
  const tl = new THREE.TextureLoader(), names = Object.entries(FILES[id]);
  const [gltf, ...tex] = await Promise.all([new GLTFLoader().loadAsync(`${DIR}${id}.glb`), ...names.map(([, f]) => tl.loadAsync(DIR + f))]);
  const kit = { geo: {}, tex: {}, bones: null, inverses: null };
  names.forEach(([k], i) => {
    const t = tex[i];
    if (k !== 'grain') t.colorSpace = THREE.SRGBColorSpace;   // (a height, not a colour)
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    kit.tex[k] = t;
  });
  gltf.scene.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    kit.geo[o.name] = o.geometry;
    kit.bones = o.skeleton.bones.map((b) => [b.name, b.position.clone()]);
    kit.inverses = o.skeleton.boneInverses;
    const c = o.geometry.attributes.color;
    if (!c) return;
    // (kept as square roots in the file: finer steps in the darks)
    const out = new Uint16Array(c.count * 3);
    for (let i = 0; i < c.count; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = Math.round(c.getComponent(i, k) ** 2 * 65535);
    o.geometry.setAttribute('color', new THREE.BufferAttribute(out, 3, true));
  });
  kits[id] = kit;
}

// The model's meshes on a skeleton of loose bones, each set every frame
function assemble(id, root, mats) {
  const kit = kits[id], bone = {}, at = {};
  const bones = kit.bones.map(([name, p]) => {
    const b = bone[name] = new THREE.Bone();
    b.position.copy(at[name] = p);
    root.add(b);
    return b;
  });
  const skeleton = new THREE.Skeleton(bones, kit.inverses);
  for (const [name, geo] of Object.entries(kit.geo)) {
    const m = new THREE.SkinnedMesh(geo, mats[name]);
    m.frustumCulled = false;
    root.add(m);
    m.bind(skeleton, new THREE.Matrix4());
    // a lighter copy of the whole figure only throws the shadow
    if (name === 'cast') { m.visible = false; m.userData.casts = m.userData.castOnly = true; }
  }
  return { bone, at };
}

// ---------------- turning a bone ----------------
const fx = V3(), fy = V3(), fz = V3(), fm = new THREE.Matrix4();
// the turn of a limb that points along dir with its front towards front
function frame(q, dir, front) {
  fy.copy(dir).normalize();
  fz.copy(front).addScaledVector(fy, -front.dot(fy));
  if (fz.lengthSq() < 1e-8) fz.set(fy.y, fy.z, fy.x).addScaledVector(fy, -(fy.x * fy.y + fy.y * fy.z + fy.z * fy.x));
  fz.normalize();
  fx.crossVectors(fy, fz);
  return q.setFromRotationMatrix(fm.makeBasis(fx, fy, fz));
}
// how to get from a bone's frame as sculpted to its frame now
const unframe = (dir, front) => frame(Q(), dir, front).invert();

// ---------------- the Philosopher ----------------
// where the racket's handle lies in his fists as sculpted: the way it points
// and its middle, from the wrist (tools/players prints both)
const GRIP = { R: [V3(0.3744, 0.4511, 0.8102), V3(-0.0234, -0.0473, 0.0572)], L: [V3(-0.3744, 0.4511, 0.8102), V3(0.0242, -0.0654, 0.0677)] };
const UARM = 0.3, FARM = 0.29;
// the six bones of the skirt: whose leg pushes it, front or back
const SKIRT = [['skFL', 1, 1], ['skFR', 0, 1], ['skSL', 1, 0], ['skSR', 0, 0], ['skBL', 1, -1], ['skBR', 0, -1]];

function buildPhilosopher(colors) {
  const root = new THREE.Group(), { tex } = kits.philosopher;
  const { bone, at } = assemble('philosopher', root, {
    skin: litMat({ map: tex.skin, vertexColors: true, roughness: 0.56 }),
    cloth: litMat({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide }),
    hair: litMat({ map: tex.hair, vertexColors: true, roughness: 0.45 }),
    metal: litMat({ vertexColors: true, roughness: 0.3, metalness: 1 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(1.5, 1.5, 1.5), toneMapped: false }),
    cast: new THREE.MeshBasicMaterial(),
  });
  const racket = buildRacket(colors.glow, true);
  root.add(racket);
  const rig = new PhilosopherRig(root, at.armAL.x, at.armAL.y - at.pelvis.y, at.armAL.z);

  const from = (a, b) => V3().subVectors(at[b], at[a]);
  const FWD = V3(0, 0, 1);
  const legs = ['R', 'L'].map((s) => ({
    thigh: bone['thigh' + s], shin: bone['shin' + s], foot: bone['foot' + s],
    t0: unframe(from('thigh' + s, 'shin' + s), FWD), s0: unframe(from('shin' + s, 'foot' + s), FWD), dir: V3(),
  }));
  const arms = ['R', 'L'].map((s) => {
    const u = from('armA' + s, 'foreA' + s), f = from('foreA' + s, 'hand' + s), n = V3().crossVectors(u, f).normalize();
    return {
      armA: bone['armA' + s], armB: bone['armB' + s], foreA: bone['foreA' + s], foreB: bone['foreB' + s], hand: bone['hand' + s],
      u: u.clone().normalize(), f: f.clone().normalize(), u0: unframe(u, n), f0: unframe(f, n), n: n.clone(),
      h0: unframe(GRIP[s][0], f), grip: GRIP[s][1], elbow: V3(), wrist: V3(),
    };
  });
  const skirt = SKIRT.map(([name, leg, end]) => ({ b: bone[name], leg, end, x: 0, z: 0, vx: 0, vz: 0, off: V3().subVectors(at[name], at.pelvis) }));

  const v = V3(), w = V3(), a = V3(), q = Q(), qi = Q(), turn = new THREE.Euler();
  // a bone fixed in another's frame: at its own place, carried by q about o
  const carry = (b, name, base, o, q0) => b.position.subVectors(at[name], at[base]).applyQuaternion(q0).add(o);
  let last = 0;
  return {
    root, id: 'philosopher',
    update(pose, dirRx, dirFw, info) {
      const M = rig.step(pose, info), { body } = rig;
      const dt = Math.min(0.05, Math.max(0, pose.t - last)) || 0;
      last = pose.t;

      // the trunk: the pelvis turns with the hips, the chest with the
      // shoulders, the waist in between; the head looks its own way
      const { pelvis, spine, chest, neck, head, mane } = bone, o = body.position;
      pelvis.quaternion.setFromEuler(turn.set(body.rotation.x * 0.5, M.hipYaw, body.rotation.z * 0.5, 'YXZ'));
      chest.quaternion.copy(body.quaternion);
      spine.quaternion.slerpQuaternions(pelvis.quaternion, chest.quaternion, 0.5);
      pelvis.position.copy(o);
      carry(spine, 'spine', 'pelvis', o, spine.quaternion);
      carry(chest, 'chest', 'pelvis', o, chest.quaternion);
      head.quaternion.copy(body.quaternion).multiply(q.setFromAxisAngle(w.set(0, 1, 0), rig.head));
      neck.quaternion.slerpQuaternions(chest.quaternion, head.quaternion, 0.5);
      carry(neck, 'neck', 'pelvis', o, chest.quaternion);
      carry(head, 'head', 'neck', neck.position, neck.quaternion);
      // (his hair trails the head's turns)
      mane.quaternion.slerp(q.slerpQuaternions(chest.quaternion, head.quaternion, 0.7), dt ? 1 - Math.exp(-9 * dt) : 1);
      mane.position.copy(head.position);

      rig.legs.forEach((l, i) => {
        const b = legs[i];
        b.dir.subVectors(l.knee, l.hip).normalize();
        b.thigh.position.copy(l.hip);
        b.thigh.quaternion.copy(frame(q, b.dir, l.hint)).multiply(b.t0);
        b.shin.position.copy(l.knee);
        w.set(Math.sin(l.yaw), 0, Math.cos(l.yaw));
        b.shin.quaternion.copy(frame(q, v.subVectors(l.foot, l.knee), a.copy(l.hint).normalize().lerp(w, 0.5))).multiply(b.s0);
        // a lifted foot points its toes down behind him, up in front
        const ahead = (l.foot.x - l.hip.x) * Math.sin(M.hipYaw) + (l.foot.z - l.hip.z) * Math.cos(M.hipYaw);
        b.foot.position.copy(l.foot);
        b.foot.quaternion.setFromEuler(turn.set(Math.min(1.1, l.lift * 4) * Math.max(-0.35, Math.min(1, 0.25 - ahead * 3)), l.yaw, 0, 'YXZ'));
      });

      // the skirt: pushed by the thighs, hanging and swinging back after
      qi.copy(pelvis.quaternion).invert();
      const push = legs.map((l) => { v.copy(l.dir).applyQuaternion(qi); return [Math.atan2(v.z, -v.y), Math.atan2(v.x, -v.y)]; });
      for (const s of skirt) {
        const [f, side] = push[s.leg], other = push[1 - s.leg][0], sg = s.leg ? 1 : -1;
        let x = s.end > 0 ? Math.max(0.04, f, other * 0.4) : s.end < 0 ? Math.min(-0.03, f, other * 0.4) : f * 0.8;
        x = -x * 1.08 + spdLean(M) * 0.25;
        const z = sg * Math.max(0, side * sg) * 0.9 + (s.end ? 0 : sg * Math.abs(f) * 0.12);
        // a soft spring, never inside the leg
        s.vx += ((x - s.x) * 260 - s.vx * 22) * dt; s.x += s.vx * dt;
        s.vz += ((z - s.z) * 260 - s.vz * 22) * dt; s.z += s.vz * dt;
        if (!dt) { s.x = x; s.z = z; s.vx = s.vz = 0; }
        if (s.end > 0) s.x = Math.min(s.x, x + 0.03); else if (s.end < 0) s.x = Math.max(s.x, x - 0.03);
        s.b.position.copy(s.off).applyQuaternion(pelvis.quaternion).add(o);
        s.b.quaternion.copy(pelvis.quaternion).multiply(q.setFromEuler(turn.set(s.x, 0, s.z, 'XYZ')));
      }

      rig.arms.forEach((r, i) => {
        const b = arms[i], fd = v;
        // the wrist sits behind whatever the fist holds: find the forearm,
        // turn the hand, and once more from there
        b.elbow.copy(r.elbow);
        for (let k = 0; k < 2; k++) {
          fd.subVectors(k ? b.wrist : r.hand, b.elbow).normalize();
          if (i === 0) {
            // (a wrist only bends so far: past that the handle lies across the palm)
            const along = Math.max(-0.65, Math.min(0.72, M.shaft.dot(fd)));
            a.copy(M.shaft).addScaledVector(fd, -M.shaft.dot(fd));
            if (a.lengthSq() < 1e-4) a.copy(b.n);
            a.normalize().multiplyScalar(Math.sqrt(1 - along * along)).addScaledVector(fd, along);
            b.hand.quaternion.copy(frame(q, a, fd)).multiply(b.h0);
          } else b.hand.quaternion.copy(frame(q, fd, b.n)).multiply(b.f0);
          b.wrist.copy(b.grip).applyQuaternion(b.hand.quaternion).negate().add(r.hand);
          joint3(b.elbow, r.shoulder, b.wrist, UARM, FARM, set(w, r.s * 0.6, -1, -0.2));
        }
        // (n: the axis the elbow bends about, kept while the arm is straight)
        a.subVectors(b.elbow, r.shoulder); fd.subVectors(b.wrist, b.elbow);
        w.crossVectors(a, fd);
        if (w.lengthSq() > 2e-5) b.n.copy(w).normalize();
        b.armB.position.copy(r.shoulder); b.armA.position.copy(r.shoulder);
        b.armB.quaternion.copy(frame(q, a, b.n)).multiply(b.u0);
        // the shoulder's end of the arm takes half the twist
        w.copy(a).normalize().applyQuaternion(qi.copy(body.quaternion).invert());
        b.armA.quaternion.copy(body.quaternion).multiply(q.setFromUnitVectors(b.u, w)).slerp(b.armB.quaternion, 0.5);
        b.foreA.position.copy(b.elbow); b.foreB.position.copy(b.elbow);
        b.foreA.quaternion.copy(frame(q, fd, b.n)).multiply(b.f0);
        // and the forearm half of the hand's
        q.copy(b.foreA.quaternion).invert().multiply(b.hand.quaternion);
        const tw = q.x * b.f.x + q.y * b.f.y + q.z * b.f.z;
        q.set(b.f.x * tw, b.f.y * tw, b.f.z * tw, q.w);
        if (q.lengthSq() < 1e-6) q.identity(); else q.normalize();
        b.foreB.quaternion.copy(b.foreA.quaternion).multiply(qi.identity().slerp(q, 0.5));
        b.hand.position.copy(b.elbow).add(w.copy(fd).setLength(Math.min(fd.length(), FARM)));
      });
      racket.quaternion.copy(M.q);
      racket.position.copy(rig.arms[0].hand).addScaledVector(M.shaft, -0.04);
    },
  };
}
// how far the wind of his run holds the cloth back
const spdLean = (M) => clamp01(M.spd) * M.runFw;

// ---------------- the Octopus ----------------
// How thick each tentacle is along its bones, and the tips the rig doesn't
// have. tools/players/octo.py grew the model round the same sums.
const TRAIL = [[0.07, 0], [0.135, 0.004], [0.19, 0.022], [0.222, 0.06], [0.222, 0.102], [0.192, 0.122]];   // out along the ground, then curling up
const LEG = 16, RACKET = 23, FREE = 17;   // bones: walking, racket and free tentacles
const LEG_R = Array.from({ length: LEG }, (_, k) => 0.0085 + 0.1 * (1 - k / (LEG - 1)) ** 1.12);
const RACKET_R = Array.from({ length: RACKET }, (_, k) => (0.029 + 0.049 * (1 - Math.min(1, k / 11)) ** 0.85) * (1 - 0.72 * clamp01((k - 11) / 11)));
const EYE_Y = 0.355, EYE_R = 0.3;   // where his eyes shine in the visor, from the head's foot

const DOWN = V3(0, -1, 0), UP = V3(0, 1, 0);
const ts = V3(), tu = V3(), r0 = V3(), t0 = V3(), ax = V3();
// round every joint off
function soften(P, a, b) {
  for (let n = 0; n < 2; n++) {
    ts.copy(P[a - 1]);
    for (let k = a; k < b; k++) {
      tu.copy(P[k]);
      P[k].multiplyScalar(2).add(ts).add(P[k + 1]).multiplyScalar(0.25);
      ts.copy(tu);
    }
  }
}
// The end of a tentacle wound round the racket's handle at c (along s), from
// the side the tentacle comes from
function coil(P, from, R, c, s) {
  const n = P.length;
  r0.subVectors(P[from - 3], c).addScaledVector(s, -r0.dot(s));
  const far = r0.length() || 1;
  r0.divideScalar(far);
  t0.crossVectors(s, r0);
  const start = Math.acos(Math.min(0.9, (0.019 + R[from]) / far));
  for (let k = from; k < n; k++) {
    const turn = (k - from) * 0.92, th = start + turn, rho = 0.017 + R[k] * 0.92;
    P[k].copy(c).addScaledVector(r0, rho * Math.cos(th)).addScaledVector(t0, rho * Math.sin(th)).addScaledVector(s, -0.055 + turn / (2 * Math.PI) * 0.056);
  }
}
// lay a tentacle's bones along its points, carrying the suckers' side along
// from the root without twisting
const dirAt = (out, P, k) => out.subVectors(P[Math.min(P.length - 1, k + 1)], P[Math.max(0, k - 1)]).normalize();
function lay(P, bones, rest, under, q) {
  under.copy(DOWN);
  for (let k = 0; k < P.length; k++) {
    dirAt(ts, P, k);
    under.addScaledVector(ts, -under.dot(ts)).normalize();
    frame(q, ts, under);
    if (bones) { bones[k].position.copy(P[k]); bones[k].quaternion.copy(q).multiply(rest[k]); } else rest.push(q.clone().invert());
  }
}

function buildOctopus(colors) {
  const root = new THREE.Group(), kit = kits.octopus;
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  const { bone, at } = assemble('octopus', root, {
    // (the file's shape is scaled to fit -1..1: its first bone knows by how much)
    skin: litMat({ vertexColors: true, roughness: 0.27 }, colors.glow, 0.12, { map: kit.tex.grain, size: kit.inverses[0].elements[0] / 0.27, bump: 0.003 }),
    glass: litMat({ vertexColors: true, color: 0x1c1828, roughness: 0.07, metalness: 0.75 }),
    glow,
    cast: new THREE.MeshBasicMaterial(),
  });
  const racket = buildRacket(colors.glow, true);
  root.add(racket);
  const eyes = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(colors.accent).multiplyScalar(2.2), toneMapped: false }), 2);
  eyes.frustumCulled = false;
  bone.head.add(eyes);

  const rig = new OctopusRig(root), under = V3(), q = Q(), v = V3(), w = V3(), m4 = new THREE.Matrix4();
  const limb = (c, n, src, R) => {
    const l = { src, R, bones: [], P: [], rest: [] };
    for (let k = 0; k < n; k++) { l.bones.push(bone[c + k]); l.P.push(at[c + k].clone()); }
    lay(l.P, null, l.rest, under, q);
    return l;
  };
  const legs = rig.legs.map((l, i) => Object.assign(limb('abcdef'[i], LEG, l.pts, LEG_R), { ox: Math.sin(l.az), oz: Math.cos(l.az) }));
  const held = limb('r', RACKET, rig.arms[0].pts, RACKET_R), free = limb('l', FREE, rig.arms[1].pts, FREE_R);
  const wound = free.P.map(() => V3());

  // the bag of his mantle swings after him
  const lag = V3(), lagV = V3(), was = V3(), vel = V3(), now = V3();
  let last = 0;
  return {
    root, id: 'octopus',
    update(pose, dirRx, dirFw, info) {
      rig.step(pose, dirRx, dirFw, info);
      const { body } = rig, dt = Math.min(0.05, Math.max(0, pose.t - last)) || 0;
      last = pose.t;
      const { head, bag } = bone;
      head.position.copy(body.position); head.quaternion.copy(body.quaternion); head.scale.copy(body.scale);
      if (dt) {
        now.subVectors(root.position, was).divideScalar(dt).applyQuaternion(q.copy(root.quaternion).invert());
        now.y = 0;
        v.subVectors(now, vel); vel.copy(now);
        if (v.lengthSq() < 60) lagV.addScaledVector(v, -0.32); else { lag.set(0, 0, 0); lagV.set(0, 0, 0); }   // (put somewhere else: no swing)
        lagV.addScaledVector(lag, -120 * dt).multiplyScalar(Math.exp(-8 * dt));
        lag.addScaledVector(lagV, dt).clampLength(0, 0.17);
      }
      was.copy(root.position);
      bag.position.copy(v.set(0, at.bag.y - at.head.y, 0).applyMatrix4(body.matrix));
      bag.quaternion.copy(body.quaternion).multiply(q.setFromUnitVectors(UP, w.set(lag.x, 0.5, lag.z).normalize()));
      bag.scale.copy(body.scale);
      for (let i = 0; i < 2; i++) {
        const az = (i ? 0.29 : -0.29) - rig.look;
        q.setFromAxisAngle(UP, az);
        eyes.setMatrixAt(i, m4.compose(v.set(Math.sin(az) * EYE_R, EYE_Y, Math.cos(az) * EYE_R * 0.985), q, w.set(0.047, 0.029 * rig.blink, 0.009)));
      }
      eyes.instanceMatrix.needsUpdate = true;
      glow.color.setScalar(1.15 + 0.3 * Math.sin(pose.t * 3.1));

      for (const l of legs) {
        const { P, ox, oz, R } = l;
        for (let k = 0; k < 10; k++) P[k].copy(l.src[k]);
        TRAIL.forEach(([x, y], k) => P[10 + k].copy(P[9]).add(v.set(ox * x, y, oz * x)));
        soften(P, 1, LEG - 1);
        for (let k = 0; k < LEG; k++) P[k].y = Math.max(P[k].y, R[k] * 0.9);   // on the ground, not in it
        lay(P, l.bones, l.rest, under, q);
      }
      // the racket: its tentacle winds round the handle; the free one curls
      // at its tip, or winds round too for a two-handed backhand
      racket.position.copy(rig.racket.position);
      racket.quaternion.copy(rig.racket.quaternion);
      const shaft = ax.set(0, 1, 0).applyQuaternion(racket.quaternion);
      for (let k = 0; k < 12; k++) { held.P[k].copy(held.src[k]); free.P[k].copy(free.src[k]); }
      coil(held.P, 11, RACKET_R, now2.copy(held.src[11]), shaft);
      soften(held.P, 6, 12);
      lay(held.P, held.bones, held.rest, under, q);
      dirAt(v, free.src, 11);
      w.crossVectors(v, UP);
      if (w.lengthSq() < 1e-3) w.set(1, 0, 0);
      w.normalize();
      for (let k = 12; k < FREE; k++) { v.applyAxisAngle(w, 0.62); free.P[k].copy(free.P[k - 1]).addScaledVector(v, 0.034 - 0.0025 * (k - 11)); }
      if (rig.grip > 0.01) {
        free.P.forEach((p, k) => wound[k].copy(p));
        coil(wound, 11, FREE_R, now2.copy(free.src[11]), shaft);
        for (let k = 11; k < FREE; k++) free.P[k].lerp(wound[k], rig.grip);
      }
      soften(free.P, 6, 12);
      lay(free.P, free.bones, free.rest, under, q);
    },
  };
}
const FREE_R = Array.from({ length: FREE }, (_, k) => 0.01 + 0.068 * (1 - k / (FREE - 1)) ** 0.95), now2 = V3();

// one of the players as a sculpted model (once personReady): { root, id, update }
export function buildPerson(id, colors) {
  return id === 'octopus' ? buildOctopus(colors) : buildPhilosopher(colors);
}
