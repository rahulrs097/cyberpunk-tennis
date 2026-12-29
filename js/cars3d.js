// The cars parked round the 3D courts (models/cars, made by tools/cars).
// Each body has a lighter one to stand in for it further away, in paint that
// catches the rooftop's lamps, the city's lights and the rain (js/real3d.js
// lights them). Smooth and Balanced get smaller pictures and cheaper light.
// The covered cars among them are render3d.js's own.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { litMat } from './real3d.js';

const DIR = 'models/cars/';
const KINDS = ['sedan', 'hatch', 'suv', 'coupe', 'city', 'van', 'pickup'];
// metallic paints that suit a night lot: mostly greys, some deep
// colours, nothing bright enough to lose the ball against
const PAINTS = ['#6f767e', '#15191d', '#3f474f', '#66101a', '#12274c', '#7d8389', '#0c302d', '#2c1b40', '#583a16', '#1f242a'];
const OWN = { coupe: ['#7a0f16', '#0d3f86', '#8a4a0c', '#15191d'], city: ['#5e2f10', '#1d5a57', '#7d8389', '#66101a'], van: ['#525a63', '#12274c', '#3f474f'] };

const U = { sky: { value: null }, skyOn: { value: 0 }, skyBand: { value: new THREE.Vector3(-4, 18, 2.4) }, wet: { value: 0 }, beads: { value: null } };

// rain standing on the paint: beads of many sizes as a picture of slopes
function beadPicture(hash) {
  const n = 256, d = new Uint8Array(n * n * 4).fill(128);
  for (let i = 0; i < 620; i++) {
    const cx = hash(i * 1.7 + 3) * n, cy = hash(i * 2.9 + 11) * n, r = 1.6 + 5.4 * hash(i * 4.1 + 5) ** 3;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const u = (x - cx) / r, v = (y - cy) / r;
      if (u * u + v * v >= 1) continue;
      const o = (((y + n) % n) * n + ((x + n) % n)) * 4;
      d[o] = 128 + 120 * u; d[o + 1] = 128 + 120 * v;
    }
  }
  const t = new THREE.DataTexture(d, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

// The light that gets to each part: little of it down between two cars parked
// side by side (beside: is there one, on the side each way across the car),
// and less of the night's own the nearer the ground
const SHADE = `
#define GAIN 1.5
varying vec3 vAt, vAtN; varying vec2 vBeside;
float carGap() {
  float across = vAtN.z / (length(vAtN) + 1e-4);
  return 1.0 - 0.75 * (across > 0.0 ? vBeside.y : vBeside.x) * abs(across) * (1.0 - smoothstep(0.5, 1.35, vAt.y));
}
#define OPEN(at, l) carGap()
#define SKY(w) (carGap() * mix(0.5, 2.2, smoothstep(0.1, 1.1, w.y)))
`;

// The car's one material. map: everything but the paint; mat: red = the
// paint (in the instance's colour), green = roughness, blue = a lamp.
function carMat(map, mat, light) {
  const m = litMat({ map, roughness: 1, metalness: 0 }, { round: 0.3, light, shade: SHADE });
  const lit = m.onBeforeCompile;
  m.onBeforeCompile = (s) => {
    lit(s);
    Object.assign(s.uniforms, { carMat: { value: mat } }, U);
    s.vertexShader = 'attribute vec2 beside;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position; vAtN = normal; vBeside = beside;');
    s.fragmentShader = `uniform sampler2D carMat, sky, beads; uniform float skyOn, wet; uniform vec3 skyBand;
      vec4 cm; float paint;
      ` + s.fragmentShader
      .replace('#include <color_fragment>', `cm = texture2D(carMat, vMapUv);
        paint = min(cm.r * 1.25, 1.0);
        diffuseColor.rgb = texture2D(map, vMapUv).rgb + vColor * cm.r * 1.25;${light ? '\n        surf = vec2(cm.g, paint * 0.55);' : ''}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = max(cm.g, 0.05);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = paint * 0.55;')
      .replace('#include <normal_fragment_maps>', `vec3 dry = normal;${light ? '' : `
        if (wet > 0.0) {
          // the beads lie on the side each part of the car faces most
          vec3 w = abs(vAtN);
          vec2 p = w.y > w.x && w.y > w.z ? vAt.xz : w.x > w.z ? vAt.zy : vAt.xy;
          vec2 b = (texture2D(beads, p * 3.4).xy - 0.502) * wet;
          vec3 t = normalize(cross(normal, abs(normal.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
          normal = normalize(normal + (t * b.x + cross(normal, t) * b.y) * 1.3);
        }`}`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * cm.b * 2.6;')
      .replace('#include <opaque_fragment>', `{
        // the clear coat (and the glass): a sharp mirror over the paint. It
        // shows the lamp heads (or the sun), the city round the roof and the ground
        float gloss = max(paint, 1.0 - smoothstep(0.05, 0.35, cm.g));
        vec3 v = normalize(vViewPosition), r = reflect(-v, normal);
        float f = 0.045 + 0.955 * pow(1.0 - rFacing(dry, vViewPosition), 5.0);
        float turn = 4.0 * rTurn(normal), k1 = 1.0 / (1.0 + 1400.0 * turn), k2 = 1.0 / (1.0 + 90.0 * turn);   // (highlights spread, and dimmed to match)
        vec3 rw = inverseTransformDirection(r, viewMatrix);
        vec3 env = rAround(r, 0.02, 0.0, 1.4);
        if (skyOn > 0.5) {
          vec2 su = vec2(atan(rw.x, -rw.z) / 6.2831853 + 0.5, (degrees(asin(clamp(rw.y, -1.0, 1.0))) - skyBand.x) / skyBand.y);
          if (su.y > 0.0 && su.y < 1.0) { vec4 c = textureLod(sky, su, 2.5); env = mix(env, c.rgb * skyBand.z, c.a); }
        }
        vec3 hot = vec3(0.0);
        if (rDay > 0.5) {
          float a = max(dot(r, rSunV), 0.0);
          hot = SUN_C * (pow(a, 1400.0 * k1) * 34.0 * k1 + pow(a, 90.0 * k2) * 0.3 * k2);
        } else for (int i = 0; i < 6; i++) {
          vec3 l = rLamp[i] + vViewPosition; float d2 = dot(l, l); l /= sqrt(d2);
          float a = dot(r, l);
          if (a > 0.9) hot += rLampC[i] / 190.0 * (pow(a, 1400.0 * k1) * 34.0 * k1 + pow(a, 90.0 * k2) * 0.55 * k2) * smoothstep(0.1, 0.4, dot(l, rUp));
        }
        outgoingLight = rCap(outgoingLight + gloss * f * (env * (rDay > 0.5 ? 0.8 : 1.5) + hot));
      }
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'real3d-car' + (light ? '-light' : '');
  return m;
}

// ---------------- loading ----------------
let geo = null;
const mats = {}, loading = {};   // 'full' or 'light' -> { kind: material }
const setOf = (light) => (light ? 'light' : 'full');
export const carsReady = (light) => !!geo && !!mats[setOf(light)];
export function loadRealCars(light) {
  const k = setOf(light);
  if (!loading[k]) loading[k] = Promise.all([loadShapes(), loadMats(light)]).catch(() => { setTimeout(() => { loading[k] = null; }, 10000); });   // (no network: tried again a little later)
  return loading[k];
}
async function loadMats(light) {
  const tl = new THREE.TextureLoader(), s = light ? '_small' : '';
  const tex = await Promise.all(KINDS.flatMap((k) => [tl.loadAsync(`${DIR}${k}${s}.jpg`), tl.loadAsync(`${DIR}${k}_mat${s}.png`)]));
  tex.forEach((t, i) => { t.flipY = false; t.anisotropy = light ? 2 : 4; if (i % 2 === 0) t.colorSpace = THREE.SRGBColorSpace; });
  mats[setOf(light)] = Object.fromEntries(KINDS.map((k, i) => [k, carMat(tex[i * 2], tex[i * 2 + 1], light)]));
}
async function loadShapes() {
  if (geo) return;
  const gltf = await new GLTFLoader().loadAsync(DIR + 'cars.glb'), found = {};
  gltf.scene.updateMatrixWorld();
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    // (packed small in the file; metres again here)
    const g = o.geometry, p = g.attributes.position, out = new Float32Array(p.count * 3), v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).toArray(out, i * 3);
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    found[o.name] = g;
  });
  geo = found;
}

// Behind the baseline, right under the chase camera: only low, dark ones
const LOW = ['sedan', 'coupe', 'hatch'], DARK = ['#15191d', '#0c302d', '#2c1b40', '#1f242a'];
// Which car stands in each bay, and its paint: never two alike close together
export function deal(cars, hash) {
  const out = [];
  for (const q of cars) {
    const near = out.filter((o) => Math.hypot(o.x - q.x, o.y - q.y) < 6.5);
    const pick = (list, h, key) => { const left = list.filter((v) => !near.some((o) => o[key] === v)); return (left.length ? left : list)[Math.floor(hash(h) * (left.length || list.length))]; };
    const low = Math.abs(q.x) < 8, kind = pick(low ? LOW : KINDS, q.k * 4.3 + q.face, 'kind');
    out.push({ ...q, kind, paint: pick(low ? DARK : OWN[kind] || PAINTS, q.k * 2.6 + q.face * 4.3, 'paint') });
  }
  return out;
}

// cars: [{ x, y, face, k }] in game metres; V turns them into three's. The
// nose points at the court, as the baked ones' did. Each body is two
// instanced meshes, the full car and a lighter one; place() deals the cars
// in view between them. lot: every parked car, the covered ones too.
const NEAR = 15;   // closer than this (m) a car is the full one (never at Smooth and Balanced)
export function buildRealCars(cars, lot, V, hash, light) {
  if (!U.beads.value) U.beads.value = beadPicture(hash);
  const grp = new THREE.Group(), o = new THREE.Object3D(), sets = {};
  const all = grp.userData.all = deal(cars, hash).map((q) => {
    o.position.copy(V(q.x, q.y, 0));
    o.rotation.set(0, (q.face > 0 ? Math.PI : 0) + (hash(q.k * 6.1) - 0.5) * 0.06, 0);
    o.updateMatrix();
    // (is there a car close by on this side? the nose points along x)
    const near = (s) => +lot.some((c) => Math.abs(c.x - q.x) < 2 && Math.abs((q.y - c.y) * s - 2.6) < 0.8);
    const f = q.face > 0 ? -1 : 1;
    return { beside: [near(-f), near(f)], kind: q.kind, at: new THREE.Sphere(V(q.x, q.y, 0.8), 2.7), m: o.matrix.clone(), c: new THREE.Color(q.paint), was: -1 };
  });
  for (const kind of KINDS) {
    const n = all.filter((q) => q.kind === kind).length;
    sets[kind] = ['', '_far'].map((s) => {
      const m = new THREE.InstancedMesh(geo[kind + s], mats[setOf(light)][kind], Math.max(n, 1));
      m.geometry.setAttribute('beside', new THREE.InstancedBufferAttribute(new Float32Array(m.instanceMatrix.count * 2), 2));
      m.setColorAt(0, new THREE.Color());   // (so that it has room for colours from the start)
      m.frustumCulled = false;              // (place() has done it, car by car)
      m.count = 0;
      grp.add(m);
      return m;
    });
  }
  const view = new THREE.Frustum(), pm = new THREE.Matrix4();
  grp.userData.place = (cam, light) => {
    // (while the other set loads after a change of graphics, the one that's here)
    const now = mats[setOf(light)];
    if (now) for (const kind of KINDS) for (const m of sets[kind]) m.material = now[kind];
    view.setFromProjectionMatrix(pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    let moved = false;
    for (const q of all) {
      // 0 out of view, 1 near, 2 far (with some slack, so none flickers between the two)
      const d = cam.position.distanceTo(q.at.center) - (q.was === 1 ? 1 : 0);
      const is = !view.intersectsSphere(q.at) ? 0 : d < NEAR && !light ? 1 : 2;
      if (is !== q.was) q.was = is, moved = true;
    }
    if (!moved) return;
    for (const kind of KINDS) sets[kind].forEach((m, i) => {
      m.count = 0;
      for (const q of all) if (q.kind === kind && q.was === i + 1) m.setMatrixAt(m.count, q.m), m.geometry.attributes.beside.setXY(m.count, ...q.beside), m.setColorAt(m.count++, q.c);
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = m.geometry.attributes.beside.needsUpdate = true;
    });
  };
  return grp;
}
// once a frame: the city's picture to mirror (null until it has loaded; band:
// the lowest degree it shows, how many it spans, and how bright it is), and how wet it is
export function carFrame(sky, band, wet) {
  U.sky.value = sky; U.skyOn.value = sky ? 1 : 0; U.wet.value = wet;
  if (sky) U.skyBand.value.fromArray(band);
}
