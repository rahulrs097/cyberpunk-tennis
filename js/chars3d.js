// Settings > 3D models: the Octopus and the Philosopher as 3D models in
// the 3D themes, in place of the flat cards. Built here from simple shapes
// in the same look as the vector drawings in characters.js, and moved every
// frame from the same pose the cards are drawn from (render.js playerPose):
// walk cycle, ready position, backswing, ground strokes, serve and smash.
// No bones and no model files: limbs and tentacles are tapered tubes whose
// points are worked out per frame, so they bend freely.
//
// The rooftop is baked and has no live lights, so the skin is lit by a
// painted matcap (key light from the lamps above) with a cyan rim, like
// the steel posts. Set to Photorealistic, sculpted models lit by the lamps take their
// place, moved by the same rigs (OctopusRig, PhilosopherRig): js/people3d.js.
// Nothing here feeds back into the game.
import * as THREE from 'three';
import { litMat } from './real3d.js';
import { L, OctopusRig, PhilosopherRig, clamp01, lerp, set, smooth } from './rig3d.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const CT = window.CT;
// ---------------- materials ----------------
// The two painted textures here (the matcap and the racket strings) keep
// their painter and live in ordinary memory (willReadFrequently), like
// render3d's canvasTex: on a phone, switching apps can wipe GPU-backed 2D
// canvases, and three.js then re-uploads a blank one, which turned the
// whole skin black (only the glowing trim and the rim were left).
const PAINTED = new Set();
function repaint(p) {
  const g = p.cv.getContext('2d', { willReadFrequently: true });
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, p.cv.width, p.cv.height);
  p.draw(g);
  p.t.needsUpdate = true;
}
// shared: the matcap is one texture for every model, so render3d disposing
// an old model (which frees its GPU copy) must not stop it being repainted
function paintedTex(size, draw, shared = false) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const t = new THREE.CanvasTexture(cv);
  const p = { cv, draw, t };
  repaint(p);
  PAINTED.add(p);
  cv.addEventListener('contextrestored', () => repaint(p));
  if (!shared) t.addEventListener('dispose', () => PAINTED.delete(p));
  return t;
}
// back from another app (render3d's refresh): paint them all again
export function repaintChars3d() { for (const p of PAINTED) repaint(p); }

let matcap = null;
function paintMatcap() {
  const t = paintedTex(128, (g) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, 128, 128);
    const ball = g.createRadialGradient(52, 40, 4, 64, 64, 66);
    ball.addColorStop(0, '#ffffff'); ball.addColorStop(0.35, '#c9c4d6'); ball.addColorStop(0.75, '#5d5870'); ball.addColorStop(1, '#25222f');
    g.fillStyle = ball; g.beginPath(); g.arc(64, 64, 63, 0, Math.PI * 2); g.fill();
    const hot = (x, y, r, c) => { const h = g.createRadialGradient(x, y, 0, x, y, r); h.addColorStop(0, c); h.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = h; g.fillRect(0, 0, 128, 128); };
    hot(44, 28, 20, 'rgba(255,236,210,0.9)');    // the floodlight's sheen
    hot(104, 70, 26, 'rgba(255,120,200,0.35)');  // pink lamp from the side
  }, true);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// matcap skin with vertex colours and a glowing fresnel rim (the drawing's rim light)
function skinMat(rim, rimK = 1) {
  matcap = matcap || paintMatcap();
  const m = new THREE.MeshMatcapMaterial({ matcap, vertexColors: true, toneMapped: false });
  m.onBeforeCompile = (s) => {
    s.uniforms.rim = { value: new THREE.Color(rim).multiplyScalar(rimK) };
    s.fragmentShader = 'uniform vec3 rim;\n' + s.fragmentShader.replace('#include <opaque_fragment>',
      'float fr = 1.0 - abs(dot(normal, normalize(vViewPosition)));\noutgoingLight += rim * fr * fr * fr;\n#include <opaque_fragment>');
  };
  return m;
}
const glowMat = (hex, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), toneMapped: false });
// glowing parts merged by bake(): each part's colour is in its vertices
const glowsMat = () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
// what throws a shadow from the lamps (js/real3d.js LampShadows)
export const casts = (...ms) => { for (const m of ms) m.userData.casts = true; };
const glowCol = (hex, k) => new THREE.Color(hex).multiplyScalar(k);

// One mesh from several fixed parts that share a material: each part's
// transform (and colour, as vertex colours, with the material's colour
// white) baked into one geometry, so they cost one draw call, not one each.
// parts: [geometry, colour or null, transform (Object3D-like: position,
// rotation, scale), ...]
const ONE_POS = new THREE.Vector3(), ONE_Q = new THREE.Quaternion(), ONE_S = new THREE.Vector3(1, 1, 1);
function bake(parts) {
  const m = new THREE.Matrix4(), c = new THREE.Color();
  const geos = parts.map(({ geo, color, at }) => {
    const g = geo.clone();
    g.deleteAttribute('uv');
    if (at) {
      const q = at.quaternion || (at.rotation ? ONE_Q.clone().setFromEuler(at.rotation) : ONE_Q);
      m.compose(at.position || ONE_POS, q, at.scale || ONE_S);
      g.applyMatrix4(m);
    }
    if (color) {
      c.copy(color);
      const n = g.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    return g;
  });
  const out = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  return out;
}
// a part's transform for bake(), as an Object3D would have it
const at = (pos, rot, scale) => ({
  position: pos ? new THREE.Vector3(...pos) : undefined,
  rotation: rot ? new THREE.Euler(...rot) : undefined,
  scale: scale ? (typeof scale === 'number' ? new THREE.Vector3().setScalar(scale) : new THREE.Vector3(...scale)) : undefined,
});

// ---------------- tapered tubes, rebuilt in place each frame ----------------
// n points along the middle; r(i) its radius; the sucker side (-normal,
// carried along the tube) is paler, as on a real octopus arm. The tubes
// that share a material live in one TubeBatch: one geometry, one draw call
// and one upload a frame for all of them.
class TubeBatch {
  constructor(mat) { this.mat = mat; this.tubes = []; }
  add(n, rad, top, under) { const t = new Tube(n, rad, top, under, this); this.tubes.push(t); return t; }
  // once every tube is added
  build() {
    let nv = 0, ni = 0;
    for (const t of this.tubes) { t.v0 = nv; nv += t.nv; ni += t.ni; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3);
    const idx = new (nv > 65535 ? Uint32Array : Uint16Array)(ni);
    let io = 0;
    for (const t of this.tubes) {
      t.pa = pos.subarray(t.v0 * 3, (t.v0 + t.nv) * 3);
      t.na = nor.subarray(t.v0 * 3, (t.v0 + t.nv) * 3);
      t.fill(idx, io, col.subarray(t.v0 * 3, (t.v0 + t.nv) * 3));
      io += t.ni;
    }
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.nor = new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('normal', this.nor);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    return this.mesh;
  }
}
class Tube {
  constructor(n, rad, top, under, batch) {
    this.n = n; this.rad = rad; this.batch = batch;
    this.top = top; this.under = under;
    this.nv = n * rad + 1;
    this.ni = (n - 1) * rad * 6 + rad * 3;
    this.T = []; this.N = []; this.B = [];
    for (let i = 0; i < n; i++) { this.T.push(new THREE.Vector3()); this.N.push(new THREE.Vector3()); this.B.push(new THREE.Vector3()); }
    // (cos, sin round the ring)
    this.ca = new Float64Array(rad); this.sa = new Float64Array(rad);
    for (let j = 0; j < rad; j++) { const a = j / rad * Math.PI * 2; this.ca[j] = Math.cos(a); this.sa[j] = Math.sin(a); }
  }
  fill(idx, io, col) {
    const { n, rad, nv } = this, base = this.v0;
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < rad; j++) {
        const a = base + i * rad + j, b = base + i * rad + (j + 1) % rad, c = a + rad, d = b + rad;
        idx[io++] = a; idx[io++] = c; idx[io++] = b; idx[io++] = b; idx[io++] = c; idx[io++] = d;
      }
    }
    const tip = n * rad;
    for (let j = 0; j < rad; j++) { idx[io++] = base + (n - 1) * rad + j; idx[io++] = base + tip; idx[io++] = base + (n - 1) * rad + (j + 1) % rad; }
    // colour round the ring: skin on top, pale underneath
    const A = new THREE.Color(this.top), B = new THREE.Color(this.under), c = new THREE.Color();
    for (let i = 0; i < nv; i++) {
      const j = i % rad, u = i === tip ? 0 : smooth(clamp01((-Math.cos(j / rad * Math.PI * 2) - 0.2) / 0.6));
      const along = i === tip ? 1 : Math.floor(i / rad) / (n - 1);
      c.copy(A).lerp(B, u).multiplyScalar(lerp(0.8, 1.15, along));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
  }
  // pts: n Vector3s; r0 -> r1 radius (or r0 a function of 0..1 along); ref:
  // the way the sucker side faces at the base (-N)
  update(pts, r0, r1, ref) {
    const { n, rad, T, N, B, ca, sa } = this;
    for (let i = 0; i < n; i++) T[i].subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    N[0].copy(ref).negate().addScaledVector(T[0], ref.dot(T[0])).normalize();
    for (let i = 1; i < n; i++) N[i].copy(N[i - 1]).addScaledVector(T[i], -N[i - 1].dot(T[i])).normalize();
    const pa = this.pa, na = this.na, fn = typeof r0 === 'function';
    for (let i = 0; i < n; i++) {
      const Ni = N[i], Bi = B[i].crossVectors(T[i], Ni);
      const r = fn ? r0(i / (n - 1)) : lerp(r0, r1, i / (n - 1)), p = pts[i];
      for (let j = 0; j < rad; j++) {
        const c = ca[j], s = sa[j];
        const nx = Ni.x * c + Bi.x * s, ny = Ni.y * c + Bi.y * s, nz = Ni.z * c + Bi.z * s;
        const k = (i * rad + j) * 3;
        pa[k] = p.x + nx * r; pa[k + 1] = p.y + ny * r; pa[k + 2] = p.z + nz * r;
        na[k] = nx; na[k + 1] = ny; na[k + 2] = nz;
      }
    }
    if (fn) r1 = r0(1);
    const e = pts[n - 1], Te = T[n - 1], k = n * rad * 3;
    pa[k] = e.x + Te.x * r1; pa[k + 1] = e.y + Te.y * r1; pa[k + 2] = e.z + Te.z * r1;
    na[k] = Te.x; na[k + 1] = Te.y; na[k + 2] = Te.z;
    this.batch.pos.needsUpdate = true; this.batch.nor.needsUpdate = true;
  }
}

// ---------------- the racket ----------------
// real: lit by the lamps (js/people3d.js)
export function buildRacket(glow, real) {
  const g = new THREE.Group();
  const dark = real ? litMat({ color: 0x15121c, roughness: 0.8 }) : new THREE.MeshBasicMaterial({ color: 0x1a1530 });
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.017, 0.3, 8), dark);
  handle.position.y = 0.09;
  // the frame (throat and head) as one mesh
  const frame = new THREE.Mesh(bake([
    { geo: new THREE.CylinderGeometry(0.009, 0.011, 0.16, 6), at: at([-0.04, 0.3, 0], [0, 0, 0.32]) },
    { geo: new THREE.CylinderGeometry(0.009, 0.011, 0.16, 6), at: at([0.04, 0.3, 0], [0, 0, -0.32]) },
    { geo: new THREE.TorusGeometry(0.135, 0.011, 6, 32), at: at([0, 0.53, 0], null, [0.95, 1.25, 1]) },
  ]), real ? litMat({ color: new THREE.Color(glow).multiplyScalar(0.7), emissive: new THREE.Color(glow).multiplyScalar(0.1), roughness: 0.28, metalness: 0.35 }) : glowMat(glow, 1.6));
  casts(handle, frame);
  const stringTex = paintedTex(64, (c) => {
    c.strokeStyle = 'rgba(160,255,240,0.55)'; c.lineWidth = 1.5;
    for (let i = 4; i < 64; i += 6) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i, 64); c.moveTo(0, i); c.lineTo(64, i); c.stroke(); }
  });
  const strings = new THREE.Mesh(new THREE.CircleGeometry(0.13, 24), new THREE.MeshBasicMaterial({
    map: stringTex, color: new THREE.Color(glow), transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, toneMapped: false,
  }));
  strings.scale.set(0.95, 1.25, 1);
  strings.position.y = 0.53;
  g.add(handle, frame, strings);
  return g;
}

// ---------------- the Octopus ----------------
function buildOctopus3d(colors) {
  const c = colors;
  const root = new THREE.Group();
  const purple = new THREE.Color(c.main).multiplyScalar(1.25), pale = new THREE.Color('#e7b8ff');
  const skin = skinMat(c.glow, 0.9);

  // mantle: a lathe of the drawing's outline, darker towards the tentacles
  const rig = new OctopusRig(root), { body } = rig;
  root.add(body);
  const prof = new THREE.CatmullRomCurve3([[0, -0.04], [0.2, -0.01], [0.27, 0.1], [0.33, 0.33], [0.33, 0.58], [0.27, 0.82], [0.15, 0.97], [0, 1.03]].map(([r, y]) => new THREE.Vector3(r, y, 0)));
  const pts = prof.getPoints(28).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y));
  pts[pts.length - 1].x = 0;
  const mg = new THREE.LatheGeometry(pts, 32);
  {
    const p = mg.attributes.position, col = new Float32Array(p.count * 3), hi = new THREE.Color(c.main).lerp(new THREE.Color('#ffffff'), 0.3).multiplyScalar(1.2), dk = new THREE.Color(c.dark).multiplyScalar(1.4), cc = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      if (y > 0.5) cc.copy(purple).lerp(hi, (y - 0.5) / 0.53); else cc.copy(dk).lerp(purple, smooth(clamp01(y / 0.5)));
      col.set([cc.r, cc.g, cc.b], i * 3);
    }
    mg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const mantle = new THREE.Mesh(mg, skin);
  mantle.scale.set(1, 1, 0.9);
  body.add(mantle);
  casts(mantle);
  // A point on the mantle's skin at height y, round by az (0 = front),
  // pushed out by off along the surface (the lathe is 0.9 deep front to back)
  const radAt = (y) => {
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1], p1 = pts[i];
      if (y >= p0.y && y <= p1.y) return lerp(p0.x, p1.x, (y - p0.y) / (p1.y - p0.y || 1));
    }
    return 0;
  };
  const onSkin = (out, y, az, off) => {
    const r = radAt(y) + off;
    return out.set(Math.sin(az) * r, y, Math.cos(az) * r * 0.9);
  };
  // the visor: a dark oval lying on the skin across the front, as in the
  // drawing (0.47 m wide, 0.16 m tall), with the two eye lights inside it
  const VY = 0.375, VAZ = 0.72, VH = 0.08;
  {
    const RINGS = 6, SEG = 28, pos = [], idx = [], v3 = new THREE.Vector3();
    pos.push(...onSkin(v3, VY, 0, 0.006).toArray());
    for (let k = 1; k <= RINGS; k++) {
      for (let j = 0; j < SEG; j++) {
        const th = j / SEG * Math.PI * 2, rho = k / RINGS;
        pos.push(...onSkin(v3, VY + Math.sin(th) * rho * VH, Math.cos(th) * rho * VAZ, 0.006).toArray());
      }
    }
    for (let j = 0; j < SEG; j++) idx.push(0, 1 + j, 1 + (j + 1) % SEG);
    for (let k = 1; k < RINGS; k++) {
      for (let j = 0; j < SEG; j++) {
        const a0 = 1 + (k - 1) * SEG + j, a1 = 1 + (k - 1) * SEG + (j + 1) % SEG, b0 = a0 + SEG, b1 = a1 + SEG;
        idx.push(a0, b0, a1, a1, b0, b1);
      }
    }
    const vg = new THREE.BufferGeometry();
    vg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    vg.setIndex(idx);
    vg.computeVertexNormals();
    const visor = new THREE.Mesh(vg, new THREE.MeshMatcapMaterial({ matcap, color: 0x231a38, toneMapped: false, side: THREE.DoubleSide }));
    body.add(visor);
  }
  // (both eyes in one draw)
  const eyes = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), glowMat(c.accent, 2.2), 2);
  eyes.frustumCulled = false;
  body.add(eyes);
  // pulsing chromatophore spots
  const spotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(c.accent), toneMapped: false, transparent: true });
  const SPOTS = [[-0.6, 0.62, 0.02], [0.62, 0.58, 0.018], [-0.4, 0.82, 0.016], [0.42, 0.85, 0.02], [0.05, 0.93, 0.015], [-0.75, 0.22, 0.016], [0.72, 0.2, 0.018],
    [2.6, 0.7, 0.02], [-2.5, 0.62, 0.02], [2.9, 0.9, 0.016], [-2.85, 0.86, 0.015], [2.2, 0.35, 0.018], [-2.2, 0.3, 0.016], [1.6, 0.5, 0.017], [-1.55, 0.72, 0.017]];
  const spots = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), spotMat, SPOTS.length);
  SPOTS.forEach(([az, y, r], i) => {
    const rr = prof.getPoint(clamp01(y / 1.03)).x;
    spots.setMatrixAt(i, new THREE.Matrix4().compose(new THREE.Vector3(Math.sin(az) * rr, y, Math.cos(az) * rr * 0.9), new THREE.Quaternion(), new THREE.Vector3().setScalar(r * 1.1)));
  });
  spots.frustumCulled = false;
  body.add(spots);
  // the collar where the tentacles join, glowing, and circuitry down the
  // back: a glowing seam (one mesh)
  body.add(new THREE.Mesh(bake([
    { geo: new THREE.TorusGeometry(0.245, 0.022, 8, 40), color: glowCol(c.glow, 1.5), at: at([0, 0.03, 0], [Math.PI / 2, 0, 0], [1, 0.9, 1]) },
    { geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(prof.getPoints(20).filter((p) => p.y > 0.2 && p.y < 0.96).map((p) => new THREE.Vector3(0, p.y, -p.x * 0.9 - 0.006))), 16, 0.009, 5), color: glowCol(c.glow, 1.4) },
  ]), glowsMat()));

  // tentacles: six to walk on, two arms
  const N = OctopusRig.N, RAD = 9;
  // (all eight in one mesh)
  const tubes = new TubeBatch(skin);
  const legs = rig.legs.map((l) => ({ pts: l.pts, tube: tubes.add(N, RAD, purple, pale) }));
  const arms = rig.arms.map((l) => ({ pts: l.pts, tube: tubes.add(N, RAD, purple, pale) }));
  root.add(tubes.build());
  casts(tubes.mesh);
  // glowing suckers: one instanced mesh for all of them
  const SUCK = [0.3, 0.48, 0.66, 0.82], ARM_SUCK = [0.45, 0.65, 0.85];
  const suckers = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), glowMat(c.glow, 1.7), legs.length * SUCK.length + arms.length * 3);
  suckers.frustumCulled = false;
  root.add(suckers);
  const racket = buildRacket(c.glow);
  root.add(racket);

  // scratch
  const v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  let nS = 0;
  const addSucker = (tube, f, r) => {
    const i = Math.round(f * (tube.n - 1));
    const pa = tube.pa, rr = lerp(0.95, 0.75, f);
    // the ring's -N vertex (j = rad/2) is the sucker side
    const k = (i * tube.rad + Math.floor(tube.rad / 2)) * 3;
    v.set(pa[k], pa[k + 1], pa[k + 2]);
    m4.compose(v, q.identity(), sc.setScalar(r * rr));
    suckers.setMatrixAt(nS++, m4);
  };

  const DOWN = new THREE.Vector3(0, -1, 0);   // the suckers' side of a tentacle
  return {
    root, id: 'octopus',
    update(pose, dirRx, dirFw, info) {
      rig.step(pose, dirRx, dirFw, info);
      const { look, blink } = rig;
      for (let i = 0; i < 2; i++) {
        // (inside the visor: 0.09 m either side of its middle, as drawn)
        const az = (i ? 0.29 : -0.29) - look;
        onSkin(v, VY, az, 0.01);
        q.setFromAxisAngle(up, Math.atan2(Math.sin(az), Math.cos(az) * 0.9));
        eyes.setMatrixAt(i, m4.compose(v, q, sc.set(0.048, 0.03 * blink, 0.012)));
      }
      eyes.instanceMatrix.needsUpdate = true;
      spotMat.opacity = 0.55 + 0.35 * Math.sin(pose.t * 3.1);
      nS = 0;
      for (const l of legs) {
        l.tube.update(l.pts, 0.1, 0.017, DOWN);
        for (const f of SUCK) addSucker(l.tube, f, 0.026);
      }
      for (const l of arms) {
        l.tube.update(l.pts, 0.075, 0.03, DOWN);
        for (const f of ARM_SUCK) addSucker(l.tube, f, 0.02);
      }
      suckers.count = nS;
      suckers.instanceMatrix.needsUpdate = true;
      racket.position.copy(rig.racket.position);
      racket.quaternion.copy(rig.racket.quaternion);
    },
  };
}

// ---------------- the Philosopher ----------------
// a limb through a joint: a quadratic curve that passes through j halfway
function limbPts(pts, a, j, c) {
  const n = pts.length;
  const cx = 2 * j.x - (a.x + c.x) / 2, cy = 2 * j.y - (a.y + c.y) / 2, cz = 2 * j.z - (a.z + c.z) / 2;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), u = 1 - t;
    pts[i].set(u * u * a.x + 2 * u * t * cx + t * t * c.x, u * u * a.y + 2 * u * t * cy + t * t * c.y, u * u * a.z + 2 * u * t * cz + t * t * c.z);
  }
  return pts;
}
function buildPhilosopher3d(colors) {
  const c = colors;
  const root = new THREE.Group();
  const SKIN = new THREE.Color('#d49a74').multiplyScalar(1.15), HAIR = new THREE.Color('#d6dae3'), BEARD = new THREE.Color('#bcc1cc');   // silver (Rahul)
  const skin = skinMat(c.glow, 0.35);
  const cloth = skinMat(c.glow, 0.5);
  // matcap without the rim, its colour in the vertices (merged parts)
  const flat = () => new THREE.MeshMatcapMaterial({ matcap, vertexColors: true, toneMapped: false, side: THREE.DoubleSide });
  const colorGeo = (geo, fn) => {
    const p = geo.attributes.position, col = new Float32Array(p.count * 3), cc = new THREE.Color();
    for (let i = 0; i < p.count; i++) { fn(cc, p.getX(i), p.getY(i), p.getZ(i)); col.set([cc.r, cc.g, cc.b], i * 3); }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
  };
  const solid = (geo, col) => colorGeo(geo, (cc) => cc.copy(col));

  // the body from the hips up turns and leans as one
  const rig = new PhilosopherRig(root), { body } = rig;
  root.add(body);
  // chiton: white to lavender, belted, a gold hem
  const white = new THREE.Color('#ffffff'), lav = new THREE.Color(c.main).multiplyScalar(0.92);
  const prof = [[0.0, 0.6], [0.12, 0.6], [0.19, 0.56], [0.21, 0.5], [0.2, 0.32], [0.17, 0.08], [0.165, -0.04], [0.2, -0.13], [0.255, -0.24], [0.25, -0.25]];
  const tg = colorGeo(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 28),
    (cc, x, y) => cc.copy(lav).lerp(white, smooth(clamp01((y + 0.25) / 0.85))));
  const tunic = new THREE.Mesh(tg, cloth);
  tunic.material.side = THREE.DoubleSide;
  tunic.scale.set(1, 1, 0.72);
  body.add(tunic);
  casts(tunic);
  // the glowing trim, one mesh: belt, hem, and the drape over the left
  // shoulder, across the chest to the right hip (and down the back)
  body.add(new THREE.Mesh(bake([
    { geo: new THREE.TorusGeometry(0.168, 0.016, 6, 32), color: glowCol(c.accent, 1.5), at: at([0, -0.06, 0], [Math.PI / 2, 0, 0], [1, 0.72, 1]) },
    { geo: new THREE.TorusGeometry(0.253, 0.012, 6, 40), color: glowCol(c.glow, 1.5), at: at([0, -0.245, 0], [Math.PI / 2, 0, 0], [1, 0.72, 1]) },
    { geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3([L(-0.17, 0.57, 0.0), L(-0.1, 0.48, 0.15), L(0.04, 0.3, 0.15), L(0.15, 0.08, 0.13), L(0.18, -0.06, 0.1)]), 20, 0.016, 5), color: glowCol(c.glow, 1.4) },
    { geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3([L(-0.17, 0.57, 0.0), L(-0.08, 0.45, -0.15), L(0.06, 0.25, -0.15), L(0.15, 0.08, -0.13), L(0.18, -0.06, -0.1)]), 20, 0.016, 5), color: glowCol(c.glow, 1.4) },
  ]), glowsMat()));
  // neck and head
  const neck = new THREE.Mesh(solid(new THREE.CylinderGeometry(0.045, 0.052, 0.16, 10), SKIN), skin);
  neck.position.y = 0.64;
  body.add(neck);
  const head = new THREE.Group();
  head.position.set(0, 0.8, 0.01);
  body.add(head);
  const face = new THREE.Mesh(solid(new THREE.SphereGeometry(1, 22, 16), SKIN), skin);
  face.scale.set(0.108, 0.135, 0.118);
  head.add(face);
  casts(face);
  // hair: a cap over the top and the back, falling to the shoulders; the
  // beard on the lower face; and brows (one mesh)
  head.add(new THREE.Mesh(bake([
    { geo: new THREE.SphereGeometry(1, 22, 10, 0, Math.PI * 2, 0, Math.PI * 0.34), color: HAIR, at: at(null, null, [0.12, 0.148, 0.13]) },
    { geo: new THREE.SphereGeometry(1, 22, 12, Math.PI / 2 + 0.95, Math.PI * 2 - 1.9, 0, Math.PI * 0.8), color: HAIR, at: at(null, null, [0.12, 0.148, 0.13]) },
    { geo: new THREE.SphereGeometry(1, 16, 10), color: HAIR, at: at([0, -0.1, -0.075], null, [0.13, 0.15, 0.07]) },
    { geo: new THREE.SphereGeometry(1, 18, 10, Math.PI / 2 - 1.15, 2.3, Math.PI * 0.56, Math.PI * 0.4), color: BEARD, at: at(null, null, [0.115, 0.15, 0.128]) },
    { geo: new THREE.BoxGeometry(0.11, 0.012, 0.012), color: HAIR, at: at([0, 0.038, 0.11]) },
  ]), flat()));
  // eyes: one dark, one cyber (his left)
  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), new THREE.MeshBasicMaterial({ color: 0x120a20 }));
  const eyeR = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), glowMat(c.accent, 2.2));
  eyeL.position.copy(L(0.042, 0.012, 0.108)); eyeR.position.copy(L(-0.042, 0.012, 0.108));
  for (const e of [eyeL, eyeR]) { e.scale.set(0.02, 0.011, 0.01); head.add(e); }
  // headband and the glowing laurel wreath (one mesh)
  const LEAVES = 11, wreath = [{ geo: new THREE.TorusGeometry(0.124, 0.011, 6, 32), color: glowCol(c.accent, 1.5), at: at([0, 0.05, 0], [Math.PI / 2 - 0.15, 0, 0], [1, 1.08, 1]) }];
  for (let i = 0; i < LEAVES; i++) {
    const a = Math.PI / 2 + 0.75 + (i / (LEAVES - 1)) * (Math.PI * 2 - 1.5);   // round the back, open at the brow
    wreath.push({ geo: new THREE.SphereGeometry(1, 8, 5), color: glowCol(c.glow, 1.6),
      at: { position: new THREE.Vector3(Math.cos(a) * 0.132, 0.085 + 0.012 * Math.sin(i * 2.1), Math.sin(a) * 0.142), quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5 * (i % 2 ? 1 : -1), -a, 0.3)), scale: new THREE.Vector3(0.035, 0.012, 0.016) } });
  }
  head.add(new THREE.Mesh(bake(wreath), glowsMat()));

  // limbs
  // legs: a thigh and a shin, each straight, with a knee and a calf, a
  // glowing greave down the shin and a sandal on a real foot
  const pts6 = () => Array.from({ length: 6 }, () => new THREE.Vector3());
  // (the skin of both legs and both arms is one mesh, the greaves and the
  // gauntlet another)
  const skinTubes = new TubeBatch(skin), glowTubes = new TubeBatch(glowMat(c.accent, 1.4)), clothTubes = new TubeBatch(cloth);
  const legs = [1, -1].map((s) => ({ s, thigh: skinTubes.add(6, 12, SKIN, SKIN), shin: skinTubes.add(6, 12, SKIN, SKIN), greave: glowTubes.add(4, 10, white, white), tp: pts6(), sp: pts6(), g: Array.from({ length: 4 }, () => new THREE.Vector3()) }));
  // the pairs of knees, hands, feet and sandals: one draw for each pair
  const pair = (geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, 2); m.frustumCulled = false; root.add(m); return m; };
  const knees = pair(solid(new THREE.SphereGeometry(1, 12, 8).scale(0.052, 0.052, 0.052), SKIN), skin);
  const feet = pair(bake([{ geo: new THREE.SphereGeometry(1, 14, 8), color: SKIN, at: at([0, 0.034, 0.055], null, [0.045, 0.032, 0.105]) }]), skin);
  const soles = pair(bake([
    { geo: new THREE.BoxGeometry(0.1, 0.018, 0.25), color: new THREE.Color('#5a3820'), at: at([0, 0.009, 0.05]) },
    { geo: new THREE.TorusGeometry(0.048, 0.008, 5, 16), color: new THREE.Color('#8a5c34'), at: at([0, 0.05, 0.08], [0.5, 0, 0], [1, 0.75, 1]) },
  ]), flat());
  const sandal = new THREE.Object3D();
  const thighR = (u) => lerp(0.078, 0.054, u);
  const shinR = (u) => 0.042 + 0.016 * Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u * 0.4) - 0.008 * u;   // the calf
  const greaveR = (u) => shinR(lerp(0.22, 0.8, u)) + 0.008;
  const arms = [1, -1].map((s) => ({ s, tube: skinTubes.add(10, 10, SKIN, SKIN), pts: Array.from({ length: 10 }, () => new THREE.Vector3()) }));
  const gaunt = glowTubes.add(4, 8, white, white), gpts = Array.from({ length: 4 }, () => new THREE.Vector3());
  const sleeve = clothTubes.add(4, 10, white, white), spts = Array.from({ length: 4 }, () => new THREE.Vector3());
  root.add(skinTubes.build(), glowTubes.build(), clothTubes.build());
  casts(skinTubes.mesh, clothTubes.mesh);
  const hands = pair(solid(new THREE.SphereGeometry(1, 10, 8).scale(0.045, 0.045, 0.045), SKIN), skin);
  const m4 = new THREE.Matrix4();
  const racket = buildRacket(c.glow);
  root.add(racket);

  const hint = new THREE.Vector3();
  return {
    root, id: 'philosopher',
    update(pose, dirRx, dirFw, info) {
      const M = rig.step(pose, info);
      head.rotation.y = rig.head;
      eyeL.scale.y = eyeR.scale.y = 0.011 * rig.blink;
      rig.legs.forEach(({ hip, knee, foot, lift, yaw }, i) => {
        const l = legs[i];
        for (let k = 0; k < 6; k++) { l.tp[k].lerpVectors(hip, knee, k / 5); l.sp[k].lerpVectors(knee, foot, k / 5); }
        l.thigh.update(l.tp, thighR, 0, hint.set(0, 0, -1));
        l.shin.update(l.sp, shinR, 0, hint.set(0, 0, -1));
        knees.setMatrixAt(i, m4.makeTranslation(knee));
        for (let k = 0; k < 4; k++) l.g[k].lerpVectors(knee, foot, lerp(0.22, 0.8, k / 3));
        l.greave.update(l.g, greaveR, 0, hint.set(0, 0, -1));
        // the foot rolls off the toe as it lifts
        sandal.position.set(foot.x, lift, foot.z);
        sandal.rotation.set(-lift * 2.2, yaw, 0, 'YXZ');
        sandal.updateMatrix();
        feet.setMatrixAt(i, sandal.matrix);
        soles.setMatrixAt(i, sandal.matrix);
      });
      knees.instanceMatrix.needsUpdate = feet.instanceMatrix.needsUpdate = soles.instanceMatrix.needsUpdate = true;
      rig.arms.forEach(({ shoulder, elbow, hand }, i) => {
        const a = arms[i];
        a.tube.update(limbPts(a.pts, shoulder, elbow, hand), 0.05, 0.038, hint.set(0, 1, 0));
        hands.setMatrixAt(i, m4.makeTranslation(hand));
        if (i === 0) {
          for (let k = 0; k < 4; k++) gpts[k].lerpVectors(elbow, hand, lerp(0.35, 0.95, k / 3));
          gaunt.update(gpts, 0.05, 0.046, hint.set(0, 1, 0));
        } else {
          for (let k = 0; k < 4; k++) spts[k].lerpVectors(shoulder, elbow, lerp(-0.1, 0.5, k / 3));
          sleeve.update(spts, 0.07, 0.06, hint.set(0, 1, 0));
        }
      });
      hands.instanceMatrix.needsUpdate = true;
      racket.quaternion.copy(M.q);
      racket.position.copy(rig.arms[0].hand).addScaledVector(M.shaft, -0.04);
    },
  };
}

// one of the two players as a 3D model: { root, id, update(pose, dirRx, dirFw, info) }
export function buildCharacter3d(id, colors) {
  return id === 'octopus' ? buildOctopus3d(colors) : buildPhilosopher3d(colors);
}
