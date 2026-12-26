// Settings > 3D players: the Philosopher and the Octopus as sculpted models
// (models/players, made by tools/players) in the 3D themes, in place of the
// flat cards, lit by the rooftop's own lamps (js/real3d.js). One skinned
// model each: its bones are laid along the joints js/rig3d.js works out from
// the pose. Nothing here feeds back into the game.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Body, glowMat, litMat, thicken } from './real3d.js';
import { OctopusRig, PhilosopherRig, clamp01, joint3 } from './rig3d.js';

const DIR = 'models/players/';
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();

// ---------------- loading ----------------
// Each comes in full and light (fewer triangles, for Smooth and Balanced),
// on the same bones and with the same pictures.
const kits = {};   // file -> { geo: { part: geometry }, bones: [name, at], inverses, tex }
const loading = {}, pictures = {};
const fileOf = (id, light) => id + (light ? '_light' : '');
export const personReady = (id, light) => !!kits[fileOf(id, light)];
export function loadPeople(light) {
  const key = light ? 'light' : 'full';
  if (!loading[key]) loading[key] = Promise.all(Object.keys(FILES).map((id) => loadKit(id, light))).catch(() => { setTimeout(() => { loading[key] = null; }, 10000); });   // (no network: tried again a little later)
  return loading[key];
}
const FILES = { philosopher: { skin: 'philosopher-skin.jpg', hair: 'hair.png' }, octopus: { grain: 'octopus-grain.png' } };
const picture = (k, f) => pictures[f] || (pictures[f] = new THREE.TextureLoader().loadAsync(DIR + f).then((t) => {
  if (k !== 'grain') t.colorSpace = THREE.SRGBColorSpace;   // (a height, not a colour)
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}).catch((e) => { pictures[f] = null; throw e; }));

async function loadKit(id, light) {
  const names = Object.entries(FILES[id]);
  const [gltf, ...tex] = await Promise.all([new GLTFLoader().loadAsync(`${DIR}${fileOf(id, light)}.glb`), ...names.map(([k, f]) => picture(k, f))]);
  const kit = { geo: {}, tex: Object.fromEntries(names.map(([k], n) => [k, tex[n]])), bones: null, inverses: null };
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
  thicken(kit.geo.glow, kit.inverses[0].elements[0]);
  kits[fileOf(id, light)] = kit;
}

// First person: of your own model only the forearms and hands (or the ends
// of the tentacles) are drawn, round the racket, fading out up the arm. Each
// corner's share of those bones (keep: how much of each bone, by name) goes
// with the shape as rKeep; the triangles with none of it are left out. Made
// once per model file; it shares the model's own corners.
function armsOnly(kit, name, keep) {
  const fp = kit.fp || (kit.fp = {});
  if (name in fp) return fp[name];
  const geo = kit.geo[name], si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight, idx = geo.index;
  const share = kit.bones.map(([b]) => keep(b));
  const w = new Float32Array(si.count);
  for (let i = 0; i < si.count; i++) for (let k = 0; k < 4; k++) w[i] += share[si.getComponent(i, k)] * sw.getComponent(i, k);
  const tris = [];
  const n = idx ? idx.count : si.count, at = (j) => (idx ? idx.getX(j) : j);
  for (let j = 0; j < n; j += 3) if (Math.max(w[at(j)], w[at(j + 1)], w[at(j + 2)]) > FADE[0]) tris.push(at(j), at(j + 1), at(j + 2));
  if (!tris.length) return (fp[name] = null);
  const out = new THREE.BufferGeometry();
  for (const [a, attr] of Object.entries(geo.attributes)) out.setAttribute(a, attr);
  out.setAttribute('rKeep', new THREE.BufferAttribute(w, 1));
  out.setIndex(tris);
  return (fp[name] = out);
}
// (where the arm fades out: from none at FADE[0] of the share to all at FADE[1])
const FADE = [0.3, 0.8];
// The same material, fading out by rKeep (see-through: drawn after the
// solid things, still hiding what is behind it)
function fading(m) {
  const c = m.clone();
  c.transparent = true;
  c.onBeforeCompile = (s, gl) => {
    m.onBeforeCompile(s, gl);
    s.vertexShader = 'attribute float rKeep; varying float vKeep;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvKeep = rKeep;');
    s.fragmentShader = 'varying float vKeep;\n' + s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.a *= smoothstep(${FADE[0].toFixed(2)}, ${FADE[1].toFixed(2)}, vKeep);
      if (diffuseColor.a < 0.004) discard;`);
  };
  c.customProgramCacheKey = () => m.customProgramCacheKey() + '-fade';
  return c;
}

// The model's meshes on a skeleton of loose bones, each set every frame.
// keep: how much of each bone is the arms seen in first person (armsOnly)
function assemble(kit, root, mats, keep) {
  const bone = {}, at = {}, whole = [], arms = [];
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
    if (name === 'cast') { m.visible = false; m.userData.casts = m.userData.castOnly = true; continue; }
    whole.push(m);
    const part = armsOnly(kit, name, keep);
    if (!part) continue;
    const a = new THREE.SkinnedMesh(part, fading(mats[name]));
    a.frustumCulled = false;
    a.visible = false;
    root.add(a);
    a.bind(skeleton, new THREE.Matrix4());
    arms.push(a);
  }
  // seen from your own eyes: only the arms (and the racket, which isn't skinned)
  let fp = false;
  const firstPerson = (on, also = []) => {
    if (on === fp) return;
    fp = on;
    for (const m of whole) m.visible = !on;
    for (const m of arms) m.visible = on;
    for (const m of also) m.visible = !on;
  };
  return { bone, at, firstPerson };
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

// ---------------- the racket ----------------
// strings: a fine grid (kept in memory, so a phone that drops the picture gets it back)
function stringsTex() {
  const n = 64, d = new Uint8Array(n * n * 4), near = (v) => Math.abs(((v + 0.5 - 4) % 6 + 9) % 6 - 3);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) d.set([160, 255, 240, 140 * Math.min(1, Math.max(0, 1.25 - Math.min(near(x), near(y))))], (y * n + x) * 4);
  const t = new THREE.DataTexture(d, n, n);
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
function buildRacket(glow, light, body) {
  const g = new THREE.Group(), c = new THREE.Color(glow);
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.017, 0.3, 8), litMat({ color: 0x15121c, roughness: 0.8 }, { light, body }));
  handle.position.y = 0.09;
  // the frame (throat and head) as one mesh
  const bar = (s) => new THREE.CylinderGeometry(0.009, 0.011, 0.16, 6).rotateZ(s * 0.32).translate(s * -0.04, 0.3, 0);
  const frame = new THREE.Mesh(mergeGeometries([bar(1), bar(-1), new THREE.TorusGeometry(0.135, 0.011, 6, 32).scale(0.95, 1.25, 1).translate(0, 0.53, 0)]),
    litMat({ color: c.clone().multiplyScalar(0.7), emissive: c.clone().multiplyScalar(0.1), roughness: 0.28, metalness: 0.35 }, { light, body }));
  handle.userData.casts = frame.userData.casts = true;   // (js/real3d.js LampShadows)
  const strings = new THREE.Mesh(new THREE.CircleGeometry(0.13, 24), new THREE.MeshBasicMaterial({
    map: stringsTex(), color: c, transparent: true, opacity: 0.55, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false, toneMapped: false,
  }));
  strings.scale.set(0.95, 1.25, 1);
  strings.position.y = 0.53;
  g.add(handle, frame, strings);
  return g;
}

// ---------------- the Philosopher ----------------
// where the racket's handle lies in his fists as sculpted: the way it points
// and its middle, from the wrist (tools/players prints both)
const GRIP = { R: [V3(0.3744, 0.4511, 0.8102), V3(-0.0234, -0.0473, 0.0572)], L: [V3(-0.3744, 0.4511, 0.8102), V3(0.0242, -0.0654, 0.0677)] };
const UARM = 0.3, FARM = 0.29;
// the six bones of the skirt: whose leg pushes it, front or back
const SKIRT = [['skFL', 1, 1], ['skFR', 0, 1], ['skSL', 1, 0], ['skSR', 0, 0], ['skBL', 1, -1], ['skBR', 0, -1]];

function buildPhilosopher(kit, colors, light) {
  const root = new THREE.Group(), body = new Body(root), { tex } = kit;
  const { bone, at, firstPerson } = assemble(kit, root, {
    skin: litMat({ map: tex.skin, vertexColors: true, roughness: 0.56 }, { light, body }),
    cloth: litMat({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide }, { light, body }),
    hair: litMat({ map: tex.hair, vertexColors: true, roughness: 0.45 }, { light, body }),
    metal: litMat({ vertexColors: true, roughness: 0.3, metalness: 1 }, { light, body }),
    glow: glowMat(kit.inverses[0].elements[0], { color: new THREE.Color(1.5, 1.5, 1.5) }),
    cast: new THREE.MeshBasicMaterial(),
  }, (b) => (/^(armB|foreA|foreB|hand)[RL]$/.test(b) ? 1 : 0));
  const racket = buildRacket(colors.glow, light, body);
  root.add(racket);
  body.balls = [[bone.head, 0, 0.07, 0, 0.14], [bone.chest, 0, 0.17, 0.02, 0.2], [bone.pelvis, 0, 0, 0, 0.19]];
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
    root, id: 'philosopher', palm: rig.palm, get caught() { return rig.caught; }, firstPerson, racket,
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
          // (n: the axis the elbow bends about, from the side it points to:
          // the same however straight the arm is, so the hand and sleeve
          // don't twist back and forth)
          fd.subVectors(k ? b.wrist : r.hand, r.shoulder).normalize();
          w.copy(r.hint).addScaledVector(fd, -r.hint.dot(fd));
          if (w.lengthSq() > 1e-3) b.n.crossVectors(w, fd).normalize();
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
          joint3(b.elbow, r.shoulder, b.wrist, UARM, FARM, r.hint);
        }
        a.subVectors(b.elbow, r.shoulder); fd.subVectors(b.wrist, b.elbow);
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
const FP_FROM = 6;   // first person: the two front tentacles fade in over the 3 bones from this one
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

function buildOctopus(kit, colors, light) {
  const root = new THREE.Group(), body = new Body(root);
  const glow = glowMat(kit.inverses[0].elements[0]);
  const { bone, at, firstPerson } = assemble(kit, root, {
    // (the file's shape is scaled to fit -1..1: its first bone knows by how much)
    skin: litMat({ vertexColors: true, roughness: 0.27 }, { rim: colors.glow, rimK: 0.12, grain: { map: kit.tex.grain, size: kit.inverses[0].elements[0] / 0.27, bump: 0.003 }, light, body }),
    glass: litMat({ vertexColors: true, color: 0x1c1828, roughness: 0.07, metalness: 0.75 }, { light, body }),
    glow,
    cast: new THREE.MeshBasicMaterial(),
  }, (b) => (/^[rl]\d+$/.test(b) ? clamp01((b.slice(1) - FP_FROM) / 3) : 0));
  const racket = buildRacket(colors.glow, light, body);
  root.add(racket);
  const eyes = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(colors.accent).multiplyScalar(2.2), toneMapped: false }), 2);
  eyes.frustumCulled = false;
  bone.head.add(eyes);

  body.balls = [[bone.bag, 0, 0, 0, 0.29], [bone.head, 0, 0.12, 0, 0.21]];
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
    root, id: 'octopus', palm: rig.palm, get caught() { return rig.caught; }, racket,
    firstPerson: (on) => firstPerson(on, [eyes]), bulky: true,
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

// one of the players as a sculpted model (once personReady): { root, id, update, racket, firstPerson }
export function buildPerson(id, colors, light) {
  return (id === 'octopus' ? buildOctopus : buildPhilosopher)(kits[fileOf(id, light)], colors, light);
}
