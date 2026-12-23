// Settings > 3D players: the Octopus and the Philosopher as 3D models in
// the 3D themes, in place of the flat cards. Built here from simple shapes
// in the same look as the vector drawings in characters.js, and moved every
// frame from the same pose the cards are drawn from (render.js playerPose):
// walk cycle, ready position, backswing, ground strokes, serve and smash.
// No bones and no model files: limbs and tentacles are tapered tubes whose
// points are worked out per frame, so they bend freely.
//
// The rooftop is baked and has no live lights, so the skin is lit by a
// painted matcap (key light from the lamps above) with a cyan rim, like
// the steel posts. Nothing here feeds back into the game.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const CT = window.CT;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const easeOut = (x) => 1 - (1 - x) * (1 - x);
const smooth = (x) => x * x * (3 - 2 * x);

// Local frame of the model: rx to its right, up, fw towards the net.
// three.js: +z is forward, so its right hand is -x.
const L = (rx, up, fw) => new THREE.Vector3(-rx, up, fw);
const set = (v, rx, up, fw) => v.set(-rx, up, fw);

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

// ---------------- realistic trial (scratch, not for main) ----------------
// Lit materials in place of the matcap: real lamp light and shadows,
// reflections of the rooftop (an environment map captured once), and
// procedural surface detail (bump) in the model's own space.
const REALS = [];
const NOISE = `
varying vec3 vObj;
uniform float uBump; uniform vec3 uFreq; uniform float uMot; uniform float uMotF; uniform float uFold; uniform vec3 uRim;
float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p){ return 0.55 * n3(p) + 0.3 * n3(p * 2.1) + 0.15 * n3(p * 4.3); }
`;
const KINDS = {
  //            colour k, roughness, metal, clearcoat, ccRough, sheen, sheenCol, sheenRough, bump (m), freq (x, y, z per m), fold, rim, envK
  octo:    { k: 0.95, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.06, bump: 0.0005, freq: [40, 40, 40], fold: 0, rim: 0.22, env: 1.0, mot: 0.3, motF: 14 },
  skin:    { k: 0.85, roughness: 0.58, sheen: 0.6, sheenColor: '#ff8f70', sheenRoughness: 0.5, bump: 0.0005, freq: [160, 160, 160], fold: 0, mot: 0.1, motF: 25, rim: 0.1, env: 0.45, clearcoat: 0.25, clearcoatRoughness: 0.35 },
  cloth:   { k: 0.82, roughness: 0.9, sheen: 1, sheenColor: '#ffffff', sheenRoughness: 0.4, bump: 0, freq: [300, 300, 300], fold: 0.012, mot: 0.08, motF: 6, rim: 0.12, env: 0.35 },
  hair:    { k: 0.85, roughness: 0.42, sheen: 1, sheenColor: '#ffffff', sheenRoughness: 0.25, bump: 0.0012, freq: [600, 14, 600], fold: 0, rim: 0.1, env: 0.6 },
  leather: { k: 0.9, roughness: 0.62, clearcoat: 0.4, clearcoatRoughness: 0.4, bump: 0.0006, freq: [220, 220, 220], fold: 0, rim: 0, env: 0.4 },
};
function realMat(kind, rim, extra = {}) {
  const K = KINDS[kind];
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: K.roughness, metalness: 0,
    clearcoat: K.clearcoat || 0, clearcoatRoughness: K.clearcoatRoughness || 0,
    sheen: K.sheen || 0, sheenColor: new THREE.Color(K.sheenColor || '#000'), sheenRoughness: K.sheenRoughness || 1,
    iridescence: K.iridescence || 0, iridescenceIOR: 1.6, iridescenceThicknessRange: [250, 500],
    envMapIntensity: K.env, color: new THREE.Color(K.k, K.k, K.k), ...extra,
  });
  m.onBeforeCompile = (s) => {
    s.uniforms.uBump = { value: K.bump }; s.uniforms.uFreq = { value: new THREE.Vector3(...K.freq) };
    s.uniforms.uFold = { value: K.fold }; s.uniforms.uMot = { value: K.mot || 0 }; s.uniforms.uMotF = { value: K.motF || 10 }; s.uniforms.uRim = { value: new THREE.Color(rim || '#000').multiplyScalar(K.rim) };
    s.vertexShader = 'varying vec3 vObj;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
    s.fragmentShader = NOISE + s.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= 1.0 - uMot + 1.6 * uMot * fbm(vObj * uMotF);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        float hh = fbm(vObj * uFreq) * uBump + n3(vObj * vec3(9.0, 1.6, 9.0)) * uFold;
        vec2 dH = vec2(dFdx(hh), dFdy(hh));
        vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
        vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
        float det = dot(sx, r1) * faceDirection;
        vec3 gr = sign(det) * (dH.x * r1 + dH.y * r2);
        normal = normalize(abs(det) * normal - gr);
      }`)
      .replace('#include <opaque_fragment>', `{ float fr = 1.0 - abs(dot(normal, normalize(vViewPosition))); outgoingLight += uRim * fr * fr * fr; }
      #include <opaque_fragment>`);
  };
  REALS.push(m);
  return m;
}
export function setRealEnv(tex) { for (const m of REALS) { m.envMap = tex; m.needsUpdate = true; } }

const glowMat = (hex, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(k), toneMapped: false });
// glowing parts merged by bake(): each part's colour is in its vertices
const glowsMat = () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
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

function cubicPt(out, a, b, c, d, t) {
  const u = 1 - t;
  return out.set(0, 0, 0).addScaledVector(a, u * u * u).addScaledVector(b, 3 * u * u * t).addScaledVector(c, 3 * u * t * t).addScaledVector(d, t * t * t);
}

// ---------------- the racket ----------------
function buildRacket(glow) {
  const g = new THREE.Group();
  const dark = new THREE.MeshPhysicalMaterial({ color: 0x15121c, roughness: 0.75, clearcoat: 0.3 });
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.017, 0.3, 8), dark);
  handle.position.y = 0.09;
  // the frame (throat and head) as one mesh
  const frame = new THREE.Mesh(bake([
    { geo: new THREE.CylinderGeometry(0.009, 0.011, 0.16, 6), at: at([-0.04, 0.3, 0], [0, 0, 0.32]) },
    { geo: new THREE.CylinderGeometry(0.009, 0.011, 0.16, 6), at: at([0.04, 0.3, 0], [0, 0, -0.32]) },
    { geo: new THREE.TorusGeometry(0.135, 0.011, 6, 32), at: at([0, 0.53, 0], null, [0.95, 1.25, 1]) },
  ]), new THREE.MeshPhysicalMaterial({ color: new THREE.Color(glow).multiplyScalar(0.55), roughness: 0.22, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.05, emissive: new THREE.Color(glow).multiplyScalar(0.12), envMapIntensity: 1 }));
  REALS.push(frame.material);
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

// ---------------- the stroke, in 3D ----------------
// Where the racket hand is (h), the way the shaft points from it (d) and the
// way the strings face (n), at progress e (0..1) of a stroke, in the model's
// local frame before the shoulders turn. s = 1 for the right side.
const K_SERVE = [
  // e, hand (rx, up, fw), shaft
  [0.0, [0.30, 1.20, -0.08], [0.25, -0.6, -0.8]],
  [0.3, [0.26, 1.95, -0.20], [0.1, -1.0, -0.35]],    // trophy: racket hanging down the back
  [0.5, [0.20, 2.45, 0.22], [0.0, 1.0, 0.3]],        // contact, high up
  [0.75, [0.0, 1.55, 0.62], [-0.3, -0.35, 1.0]],
  [1.0, [-0.38, 0.98, 0.28], [-0.6, -0.8, 0.15]],
];
const tv = new THREE.Vector3(), tw = new THREE.Vector3();
function serveAt(e, out) {
  let i = 0;
  while (i < K_SERVE.length - 2 && e > K_SERVE[i + 1][0]) i++;
  const [e0, h0, d0] = K_SERVE[i], [e1, h1, d1] = K_SERVE[i + 1];
  const u = smooth(clamp01((e - e0) / (e1 - e0)));
  set(out.h, lerp(h0[0], h1[0], u), lerp(h0[1], h1[1], u), lerp(h0[2], h1[2], u));
  set(out.d, lerp(d0[0], d1[0], u), lerp(d0[1], d1[1], u), lerp(d0[2], d1[2], u)).normalize();
  set(out.n, 0, 0.15, 1);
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

// ---------------- the Octopus ----------------
function buildOctopus3d(colors) {
  const c = colors;
  const root = new THREE.Group();
  const purple = new THREE.Color(c.main).multiplyScalar(1.25), pale = new THREE.Color('#e7b8ff');
  const skin = realMat('octo', c.glow, { side: THREE.DoubleSide });

  // mantle: a lathe of the drawing's outline, darker towards the tentacles
  const body = new THREE.Group();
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
    const visor = new THREE.Mesh(vg, (() => { const v = new THREE.MeshPhysicalMaterial({ color: 0x07050c, roughness: 0.03, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 1.6, side: THREE.DoubleSide }); REALS.push(v); return v; })());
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
  const N = 12, RAD = 9;
  // (all eight in one mesh)
  const tubes = new TubeBatch(skin);
  const legs = [-2.75, -1.75, -0.6, 0.6, 1.75, 2.75].map((az, i) => ({ az, i, tube: tubes.add(N, RAD, purple, pale), pts: Array.from({ length: N }, () => new THREE.Vector3()) }));
  const arms = [1, -1].map((s) => ({ s, tube: tubes.add(N, RAD, purple, pale), pts: Array.from({ length: N }, () => new THREE.Vector3()) }));
  root.add(tubes.build());
  // glowing suckers: one instanced mesh for all of them
  const SUCK = [0.3, 0.48, 0.66, 0.82], ARM_SUCK = [0.45, 0.65, 0.85];
  const suckers = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 6), (() => { const m = new THREE.MeshPhysicalMaterial({ color: 0xf2c6e6, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1, emissive: new THREE.Color(c.glow).multiplyScalar(0.35), envMapIntensity: 0.7 }); REALS.push(m); return m; })(), legs.length * SUCK.length + arms.length * 3);
  suckers.frustumCulled = false;
  root.add(suckers);
  const racket = buildRacket(c.glow);
  root.add(racket);

  // scratch
  const v = new THREE.Vector3(), w = new THREE.Vector3(), out = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), cc = new THREE.Vector3(), d = new THREE.Vector3();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  const sh = [new THREE.Vector3(), new THREE.Vector3()], X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3();
  const OUT_R = new THREE.Vector3(-1, 0, 0.3).normalize(), OUT_L = new THREE.Vector3(1, 0, 0.3).normalize();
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

  // An arm tentacle from the shoulder to the hand, sagging under its own weight
  function arm(t, from, to, outward) {
    a.copy(from);
    d.copy(to);
    const len = a.distanceTo(d);
    b.copy(from).add(v.copy(outward).multiplyScalar(0.18)).add(w.set(0, -0.12, 0));
    cc.copy(to).add(w.set(0, -0.12 - len * 0.12, 0)).add(v.copy(outward).multiplyScalar(0.08));
    for (let i = 0; i < N; i++) cubicPt(t.pts[i], a, b, cc, d, i / (N - 1));
    t.tube.update(t.pts, 0.075, 0.03, w.set(0, -1, 0));
  }

  // the racket meeting the real ball and the turn come from Motion (below),
  // as for the Philosopher; his tentacles keep their own walk
  const mo = new Motion(1.37, true);   // a two-handed backhand
  const REACH = 1.25;   // a tentacle arm reaches further than a human one
  return {
    root, id: 'octopus',
    // pose: render.js playerPose; dir: running direction in the local frame (rx, fw)
    update(pose, dirRx, dirFw, info) {
      const M = info ? mo.step(pose, root, info, REACH) : null;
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
      const blink = t % 4.3 < 0.12 ? 0.25 : 1;
      for (let i = 0; i < 2; i++) {
        // (inside the visor: 0.09 m either side of its middle, as drawn)
        const az = (i ? 0.29 : -0.29) - look;
        onSkin(v, VY, az, 0.01);
        q.setFromAxisAngle(up, Math.atan2(Math.sin(az), Math.cos(az) * 0.9));
        eyes.setMatrixAt(i, m4.compose(v, q, sc.set(0.048, 0.03 * blink, 0.012)));
      }
      eyes.instanceMatrix.needsUpdate = true;
      spotMat.opacity = 0.55 + 0.35 * Math.sin(t * 3.1);

      // six walking tentacles; alternate ones step together
      nS = 0;
      for (const L6 of legs) {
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
        const P = L6.pts;
        for (let k = 0; k < N - 2; k++) cubicPt(P[k], a, b, cc, d, k / (N - 3));
        // the tip flicks outwards along the ground
        P[N - 2].set(d.x + ox * 0.07, d.y + 0.012, d.z + oz * 0.07);
        P[N - 1].set(d.x + ox * 0.11, d.y + 0.05 + Math.abs(wave) * 0.4, d.z + oz * 0.11);
        L6.tube.update(P, 0.1, 0.017, w.set(0, -1, 0));
        for (const f of SUCK) addSucker(L6.tube, f, 0.026);
      }

      // racket hand and its racket
      const R = A0;
      if (swinging && over) serveAt(pose.wing === 'oh' ? 0.15 + 0.85 * e : e, R);
      else if (swinging) groundAt(s, e, R);
      else if (pose.toss) { set(R.h, 0.32, 1.22 + Math.sin(t * 5) * 0.015, -0.06); set(R.d, 0.25, -0.6, -0.8).normalize(); set(R.n, 0, 0.15, 1); }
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
      arm(arms[0], sh[0], R.h, OUT_R);
      arm(arms[1], sh[1], off, OUT_L);
      for (const t2 of arms) for (const f of ARM_SUCK) addSucker(t2.tube, f, 0.02);
      suckers.count = nS;
      suckers.instanceMatrix.needsUpdate = true;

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
    },
  };
}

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
    this.wing = null; this.over = false; this.locked = false;
    this.wasSwing = false;
    this.contact = mkPose(); this.back = mkPose(); this.finish = mkPose(); this.cur = mkPose(); this.tmpP = mkPose(); this.rdy = mkPose();
    this.lastT = null;
    this.pc = new THREE.Vector3();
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
    const incoming = haveBall && g.phase === 'rally' && b.inFlight && b.lastHitter !== p.side && bv.z < -1;
    if (incoming) {
      tta = (bl.z - CONTACT_Z) / -bv.z;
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
    const over = swinging ? (pose.wing === 'oh' || pose.wing === 'serve') : this.over && this.wing != null;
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
      blendPose(cur, this.contact, this.finish, e);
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
        const q = smooth(clamp01((0.8 - tta) / 0.42));
        blendPose(cur, this.rdy, this.back, q);
        cur.h.y += 0.15 * Math.sin(q * Math.PI);   // the loop of the backswing
        if (bhGround) grip = 1;   // the free hand takes the racket back by its throat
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

// ---------------- the Philosopher ----------------
// Two-bone joint: from a to c with bone lengths l1, l2, bending towards hint.
function joint3(out, a, c, l1, l2, hint) {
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
  const skin = realMat('skin', c.glow);
  const cloth = realMat('cloth', c.glow, { side: THREE.DoubleSide });
  // matcap without the rim, its colour in the vertices (merged parts)
  const flat = (kind = 'hair') => realMat(kind, null, { side: THREE.DoubleSide });
  const colorGeo = (geo, fn) => {
    const p = geo.attributes.position, col = new Float32Array(p.count * 3), cc = new THREE.Color();
    for (let i = 0; i < p.count; i++) { fn(cc, p.getX(i), p.getY(i), p.getZ(i)); col.set([cc.r, cc.g, cc.b], i * 3); }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
  };
  const solid = (geo, col) => colorGeo(geo, (cc) => cc.copy(col));

  // the body from the hips up turns and leans as one
  const body = new THREE.Group();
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
  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), new THREE.MeshPhysicalMaterial({ color: 0x120a10, roughness: 0.05, clearcoat: 1 }));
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
  const skinTubes = new TubeBatch(skin), glowTubes = new TubeBatch((() => { const m = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(c.accent).multiplyScalar(0.85), metalness: 0.9, roughness: 0.26, clearcoat: 0.6, emissive: new THREE.Color(c.accent).multiplyScalar(0.08), envMapIntensity: 1.2 }); REALS.push(m); return m; })()), clothTubes = new TubeBatch(cloth);
  const legs = [1, -1].map((s) => ({ s, thigh: skinTubes.add(6, 12, SKIN, SKIN), shin: skinTubes.add(6, 12, SKIN, SKIN), greave: glowTubes.add(4, 10, white, white), tp: pts6(), sp: pts6(), g: Array.from({ length: 4 }, () => new THREE.Vector3()) }));
  // the pairs of knees, hands, feet and sandals: one draw for each pair
  const pair = (geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, 2); m.frustumCulled = false; root.add(m); return m; };
  const knees = pair(solid(new THREE.SphereGeometry(1, 12, 8).scale(0.052, 0.052, 0.052), SKIN), skin);
  const feet = pair(bake([{ geo: new THREE.SphereGeometry(1, 14, 8), color: SKIN, at: at([0, 0.034, 0.055], null, [0.045, 0.032, 0.105]) }]), skin);
  const soles = pair(bake([
    { geo: new THREE.BoxGeometry(0.1, 0.018, 0.25), color: new THREE.Color('#5a3820'), at: at([0, 0.009, 0.05]) },
    { geo: new THREE.TorusGeometry(0.048, 0.008, 5, 16), color: new THREE.Color('#8a5c34'), at: at([0, 0.05, 0.08], [0.5, 0, 0], [1, 0.75, 1]) },
  ]), flat('leather'));
  const sandal = new THREE.Object3D();
  const THIGH = 0.44, SHIN = 0.42, ANKLE = 0.075;
  const thighR = (u) => lerp(0.078, 0.054, u);
  const shinR = (u) => 0.042 + 0.016 * Math.sin(Math.PI * Math.min(1, u * 1.6)) * (1 - u * 0.4) - 0.008 * u;   // the calf
  const greaveR = (u) => shinR(lerp(0.22, 0.8, u)) + 0.008;
  const arms = [1, -1].map((s) => ({ s, tube: skinTubes.add(10, 10, SKIN, SKIN), pts: Array.from({ length: 10 }, () => new THREE.Vector3()) }));
  const gaunt = glowTubes.add(4, 8, white, white), gpts = Array.from({ length: 4 }, () => new THREE.Vector3());
  const sleeve = clothTubes.add(4, 10, white, white), spts = Array.from({ length: 4 }, () => new THREE.Vector3());
  root.add(skinTubes.build(), glowTubes.build(), clothTubes.build());
  const hands = pair(solid(new THREE.SphereGeometry(1, 10, 8).scale(0.045, 0.045, 0.045), SKIN), skin);
  const m4 = new THREE.Matrix4();
  const racket = buildRacket(c.glow);
  root.add(racket);

  const hip = new THREE.Vector3(), knee = new THREE.Vector3(), foot = new THREE.Vector3(), hint = new THREE.Vector3();
  const S = [new THREE.Vector3(), new THREE.Vector3()], el = new THREE.Vector3(), H = new THREE.Vector3(), O = new THREE.Vector3(), v = new THREE.Vector3();
  const ARM = 0.575;
  const mo = new Motion(SHOULDER_PH);
  return {
    root, id: 'philosopher',
    update(pose, dirRx, dirFw, info) {
      const t = pose.t;
      // (with no match to read, e.g. a menu: standing still, no ball)
      const M = mo.step(pose, root, info || STILL, ARM);
      const spd = M.spd;

      body.position.set(M.shift.x + Math.sin(t * 1.6) * 0.008 * (1 - spd), M.hipY, M.shift.z);
      body.rotation.set(0.14 * spd * M.runFw + 0.08 * M.crouch, M.torsoYaw, -0.1 * spd * M.runRx, 'YXZ');
      body.updateMatrix();
      head.rotation.y = M.headYaw - M.torsoYaw;
      const blink = (t + 1.7) % 3.9 < 0.12 ? 0.3 : 1;
      eyeL.scale.y = eyeR.scale.y = 0.011 * blink;

      // legs: two bones from the hips (turned with the pelvis) to the planted feet
      legs.forEach((l, i) => {
        const side = l.s, cy = Math.cos(M.hipYaw), sy = Math.sin(M.hipYaw);
        hip.set(body.position.x - side * 0.1 * cy, M.hipY - 0.02, body.position.z + side * 0.1 * sy);
        const f = M.feet[i];
        foot.set(f.x, ANKLE + f.lift, f.z);
        // knee straight forward, the way the hips face (barely out at all, so
        // it never bows sideways, e.g. backpedalling, seen from the front)
        hint.set(Math.sin(M.hipYaw) - side * 0.06 * Math.cos(M.hipYaw), 0.15, Math.cos(M.hipYaw) + side * 0.06 * Math.sin(M.hipYaw));
        joint3(knee, hip, foot, THIGH, SHIN, hint);
        for (let k = 0; k < 6; k++) { l.tp[k].lerpVectors(hip, knee, k / 5); l.sp[k].lerpVectors(knee, foot, k / 5); }
        l.thigh.update(l.tp, thighR, 0, hint.set(0, 0, -1));
        l.shin.update(l.sp, shinR, 0, hint.set(0, 0, -1));
        knees.setMatrixAt(i, m4.makeTranslation(knee));
        for (let k = 0; k < 4; k++) l.g[k].lerpVectors(knee, foot, lerp(0.22, 0.8, k / 3));
        l.greave.update(l.g, greaveR, 0, hint.set(0, 0, -1));
        // the foot rolls off the toe as it lifts
        sandal.position.set(f.x, f.lift, f.z);
        sandal.rotation.set(-f.lift * 2.2, f.yaw - side * 0.12, 0, 'YXZ');
        sandal.updateMatrix();
        feet.setMatrixAt(i, sandal.matrix);
        soles.setMatrixAt(i, sandal.matrix);
      });
      knees.instanceMatrix.needsUpdate = feet.instanceMatrix.needsUpdate = soles.instanceMatrix.needsUpdate = true;

      // the racket arm reaches for the racket's handle; the free arm balances
      S[0].copy(L(0.2, 0.55, 0)).applyMatrix4(body.matrix);
      S[1].copy(L(-0.2, 0.55, 0)).applyMatrix4(body.matrix);
      v.subVectors(M.hand, S[0]);
      H.copy(S[0]).addScaledVector(v, Math.min(1, ARM / (v.length() || 1)));
      O.copy(M.off);
      if (M.offOnRacket) O.copy(H).addScaledVector(M.shaft, 0.3);
      else if (M.grip > 0.001) O.lerp(v.copy(H).addScaledVector(M.shaft, 0.3), M.grip);
      v.subVectors(O, S[1]);
      O.copy(S[1]).addScaledVector(v, Math.min(1, ARM / (v.length() || 1)));
      for (let i = 0; i < 2; i++) {
        const a = arms[i], hand = i ? O : H, sd = i ? -1 : 1;
        set(hint, sd * 0.6, -1, -0.2);
        joint3(el, S[i], hand, 0.3, 0.29, hint);
        a.tube.update(limbPts(a.pts, S[i], el, hand), 0.05, 0.038, hint.set(0, 1, 0));
        hands.setMatrixAt(i, m4.makeTranslation(hand));
        if (i === 0) {
          for (let k = 0; k < 4; k++) gpts[k].lerpVectors(el, hand, lerp(0.35, 0.95, k / 3));
          gaunt.update(gpts, 0.05, 0.046, hint.set(0, 1, 0));
        } else {
          for (let k = 0; k < 4; k++) spts[k].lerpVectors(S[1], el, lerp(-0.1, 0.5, k / 3));
          sleeve.update(spts, 0.07, 0.06, hint.set(0, 1, 0));
        }
      }
      hands.instanceMatrix.needsUpdate = true;
      racket.quaternion.copy(M.q);
      racket.position.copy(H).addScaledVector(M.shaft, -0.04);
    },
  };
}

// one of the two players as a 3D model: { root, id, update(pose, dirRx, dirFw) }
export function buildCharacter3d(id, colors) {
  return id === 'octopus' ? buildOctopus3d(colors) : buildPhilosopher3d(colors);
}
