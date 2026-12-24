// Settings > 3D models > Photorealistic: the parked cars as sculpted ones
// (models/cars, made by tools/cars) in place of the bake's box cars. Three
// bodies, each with a lighter one to stand in for it further away, in
// paint that catches the rooftop's lamps, the city's lights and the rain
// (js/real3d.js lights them). The covered cars stay as they are.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { litMat } from './real3d.js';

const DIR = 'models/cars/';
const KINDS = ['sedan', 'hatch', 'suv'];
// metallic paints that suit a night lot: mostly greys, some deep
// colours, nothing bright enough to lose the ball against
const PAINTS = ['#6f767e', '#15191d', '#3f474f', '#66101a', '#12274c', '#7d8389', '#0c302d', '#2c1b40', '#583a16', '#1f242a'];

const U = { sky: { value: null }, skyOn: { value: 0 }, wet: { value: 0 }, beads: { value: null } };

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

// The car's one material. map: everything but the paint; mat: red = the
// paint (in the instance's colour), green = roughness, blue = a lamp.
function carMat(map, mat) {
  const m = litMat({ map, roughness: 1, metalness: 0 });
  const lit = m.onBeforeCompile;
  m.onBeforeCompile = (s) => {
    lit(s);
    Object.assign(s.uniforms, { carMat: { value: mat } }, U);
    s.vertexShader = 'varying vec3 vAt, vAtN;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position; vAtN = normal;');
    s.fragmentShader = `uniform sampler2D carMat, sky, beads; uniform float skyOn, wet; varying vec3 vAt, vAtN;
      vec4 cm; float paint;
      ` + s.fragmentShader
      .replace('#include <color_fragment>', `cm = texture2D(carMat, vMapUv);
        paint = min(cm.r * 1.25, 1.0);
        diffuseColor.rgb = texture2D(map, vMapUv).rgb + vColor * cm.r * 1.25;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = max(cm.g, 0.05);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = paint * 0.55;')
      .replace('#include <normal_fragment_maps>', `vec3 dry = normal;
        if (wet > 0.0) {
          // the beads lie on the side each part of the car faces most
          vec3 w = abs(vAtN);
          vec2 p = w.y > w.x && w.y > w.z ? vAt.xz : w.x > w.z ? vAt.zy : vAt.xy;
          vec2 b = (texture2D(beads, p * 3.4).xy - 0.502) * wet;
          vec3 t = normalize(cross(normal, abs(normal.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
          normal = normalize(normal + (t * b.x + cross(normal, t) * b.y) * 1.3);
        }`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * cm.b * 2.6;')
      .replace('#include <opaque_fragment>', `{
        // the clear coat (and the glass): a sharp mirror over the paint. It
        // shows the lamp heads, the city round the roof and the dark ground
        float gloss = max(paint, smoothstep(0.35, 0.05, cm.g));
        vec3 v = normalize(vViewPosition), r = reflect(-v, normal);
        float f = 0.045 + 0.955 * pow(1.0 - clamp(dot(dry, v), 0.0, 1.0), 5.0);
        vec3 rw = inverseTransformDirection(r, viewMatrix);
        vec3 env = rNight(r, 0.02);
        if (skyOn > 0.5) {
          vec2 su = vec2(atan(rw.x, -rw.z) / 6.2831853 + 0.5, (degrees(asin(clamp(rw.y, -1.0, 1.0))) + 4.0) / 18.0);
          if (su.y > 0.0 && su.y < 1.0) { vec4 c = textureLod(sky, su, 2.5); env = mix(env, c.rgb * 2.4, c.a); }
        }
        vec3 hot = vec3(0.0);
        for (int i = 0; i < 6; i++) {
          vec3 l = rLamp[i] + vViewPosition; float d2 = dot(l, l); l /= sqrt(d2);
          float a = max(dot(r, l), 0.0);
          hot += rLampC[i] / 190.0 * (pow(a, 1400.0) * 34.0 + pow(a, 90.0) * 0.55) * smoothstep(0.1, 0.4, dot(l, rUp));
        }
        outgoingLight += gloss * f * (env * 1.5 + hot);
      }
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'real3d-car';
  return m;
}

// ---------------- loading ----------------
let kit = null, loading = null;
export const carsReady = () => !!kit;
export function loadRealCars() {
  if (!loading) loading = load().catch(() => { setTimeout(() => { loading = null; }, 10000); });   // (no network: tried again a little later)
  return loading;
}
async function load() {
  const tl = new THREE.TextureLoader();
  const [gltf, ...tex] = await Promise.all([new GLTFLoader().loadAsync(DIR + 'cars.glb'), ...KINDS.flatMap((k) => [tl.loadAsync(`${DIR}${k}.jpg`), tl.loadAsync(`${DIR}${k}_mat.png`)])]);
  const geo = {};
  gltf.scene.updateMatrixWorld();
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    // (packed small in the file; metres again here)
    const g = o.geometry, p = g.attributes.position, out = new Float32Array(p.count * 3), v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).toArray(out, i * 3);
    g.setAttribute('position', new THREE.BufferAttribute(out, 3));
    geo[o.name] = g;
  });
  tex.forEach((t, i) => { t.flipY = false; t.anisotropy = 4; if (i % 2 === 0) t.colorSpace = THREE.SRGBColorSpace; });
  kit = { geo, mat: Object.fromEntries(KINDS.map((k, i) => [k, carMat(tex[i * 2], tex[i * 2 + 1])])) };
}

// cars: [{ x, y, face, k }] in game metres; V turns them into three's. The
// nose points at the court, as the baked ones' did. Each body is two
// instanced meshes, the full car and a lighter one; place() deals the cars
// in view between them.
const NEAR = 15;   // closer than this (m) a car is the full one
export function buildRealCars(cars, V, hash) {
  if (!U.beads.value) U.beads.value = beadPicture(hash);
  const grp = new THREE.Group(), o = new THREE.Object3D(), sets = {};
  const all = cars.map((q) => {
    o.position.copy(V(q.x, q.y, 0));
    o.rotation.set(0, (q.face > 0 ? Math.PI : 0) + (hash(q.k * 6.1) - 0.5) * 0.06, 0);
    o.updateMatrix();
    return { kind: KINDS[Math.floor(hash(q.k * 4.3 + q.face) * 3)], at: new THREE.Sphere(V(q.x, q.y, 0.7), 2.6), m: o.matrix.clone(),
      c: new THREE.Color(PAINTS[Math.floor(hash(q.k * 2.6 + q.face * 4.3) * PAINTS.length)]), was: -1 };
  });
  for (const kind of KINDS) {
    const n = all.filter((q) => q.kind === kind).length;
    sets[kind] = ['', '_far'].map((s) => {
      const m = new THREE.InstancedMesh(kit.geo[kind + s], kit.mat[kind], Math.max(n, 1));
      m.setColorAt(0, new THREE.Color());   // (so that it has room for colours from the start)
      m.frustumCulled = false;              // (place() has done it, car by car)
      m.count = 0;
      grp.add(m);
      return m;
    });
  }
  const view = new THREE.Frustum(), pm = new THREE.Matrix4();
  grp.userData.place = (cam) => {
    view.setFromProjectionMatrix(pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    let moved = false;
    for (const q of all) {
      // 0 out of view, 1 near, 2 far (with some slack, so none flickers between the two)
      const d = cam.position.distanceTo(q.at.center) - (q.was === 1 ? 1 : 0);
      const is = !view.intersectsSphere(q.at) ? 0 : d < NEAR ? 1 : 2;
      if (is !== q.was) q.was = is, moved = true;
    }
    if (!moved) return;
    for (const kind of KINDS) sets[kind].forEach((m, i) => {
      m.count = 0;
      for (const q of all) if (q.kind === kind && q.was === i + 1) m.setMatrixAt(m.count, q.m), m.setColorAt(m.count++, q.c);
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true;
    });
  };
  return grp;
}
// once a frame: the city's picture to mirror (null until it has loaded), and how wet it is
export function carFrame(sky, wet) {
  U.sky.value = sky; U.skyOn.value = sky ? 1 : 0; U.wet.value = wet;
}
