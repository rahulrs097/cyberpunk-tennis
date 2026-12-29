// The 3D players and parked cars (js/people3d.js and js/cars3d.js) lit by the
// rooftop's own lamps, and the players' real shadows on the court (Settings >
// Shadows).
//
// The rooftop is baked and has no live lights, so adding three.js lights
// (and shadow maps the whole court must read) would cost a phone dearly.
// Instead: 1) litMat() adds the six lamps, the floodlight over the court, the
// night sky and the city's glow to their own material, nothing else in the
// scene pays for it. They shine as they did on the baked ground
// (tools/rooftop-bake/scene.py: narrow cones straight down, the pink and
// cyan ones dimmer), so what stands in a dark bay is dark too;
// 2) LampShadows draws each player's outline as the two strongest lamps throw
// it on the ground into one small picture, laid on the court.
// Nothing here feeds back into the game.
import * as THREE from 'three';
import { LOOK, SUN_DIR } from './day3d.js';

export const LAMP_H = 7.37;     // the lamp heads' height (m)
const LAMP_I = 190;             // how bright an amber lamp is
const FLOOD = LOOK ? [0, 0, 0] : [1.2, 1.14, 1.06];   // the floodlight, from straight above (off by day: js/day3d.js)
export const CONE = [0.46, 0.89];  // a lamp's light: none this far off straight down (cosine), all of it from here in
const AMBIENT = 1.15;           // what else lights the ground, against the lamps: no shadow is black
const DRY_LAMPS = 0.2;          // how much of the lamps' light is taken off in the dry (Concrete 3D)
const NL = 6;

// one set for every lit material: the lamps where the camera sees them
const U = {
  rLamp: { value: Array.from({ length: NL }, () => new THREE.Vector3()) },
  rLampC: { value: Array.from({ length: NL }, () => new THREE.Color()) },
  rUp: { value: new THREE.Vector3(0, 1, 0) },
  rCity: { value: new THREE.Vector3(0, 0, -1) },
  rFlash: { value: 0 },
  rDry: { value: 0 },    // 1: the court is dry (Concrete 3D)
  rPx: { value: 600 },   // how many pixels a metre covers, a metre away
  rSunV: { value: new THREE.Vector3(0, 1, 0) },   // towards the sun, in the view's axes (by day)
  rSunC: { value: new THREE.Color(...(LOOK ? LOOK.sun : [0, 0, 0])) },
};
let lampsAt = [], power = [];

// the pink and cyan ones are dimmer than the amber
export const lampPower = (c) => (/ffb04a/i.test(c) ? 1 : 0.4);
const coneAt = (c) => { const t = Math.min(1, Math.max(0, (c - CONE[0]) / (CONE[1] - CONE[0]))); return t * t * (3 - 2 * t); };

// lamps: render.js LAMPS, [x, y, colour]; V turns game metres into three's
export function setLamps(lamps, V) {
  lampsAt = lamps.map(([x, y]) => V(x * 0.75, y, LAMP_H));
  power = lamps.map(([, , c]) => (LOOK ? 0 : LAMP_I * lampPower(c)));
  lamps.forEach(([, , c], i) => {
    // (amber as baked; the pink and cyan paled, as their pools on the ground are)
    const k = new THREE.Color(c);
    U.rLampC.value[i].copy(/ffb04a/i.test(c) ? k.lerp(new THREE.Color(1, 0.94, 0.85), 0.45) : k.lerp(new THREE.Color(1, 1, 1), 0.5)).multiplyScalar(LOOK ? 0 : LAMP_I * lampPower(c));
  });
}
// The light on something small at `at` (the ball): from which way and how
// much, into dir and col, the floodlight last. All of it together is the same
// wherever it flies (above the lamps too), or it would be lost in the dark.
export const NLIGHT = NL + 1;
export function lightAt(at, dir, col) {
  let sum = 0;
  if (LOOK) {   // by day: the sun, and the sky from above
    for (let i = 0; i < NLIGHT; i++) {
      if (i === 0) dir[i].copy(SUN_DIR), col[i].setRGB(...LOOK.sun);
      else if (i === 1) dir[i].set(0, 1, 0), col[i].setRGB(...LOOK.sky).multiplyScalar(2.2);
      else col[i].setRGB(0, 0, 0);
      sum += (col[i].r + col[i].g + col[i].b) / 3;
    }
    for (const c of col) c.multiplyScalar(BALL_DAY / sum);
    return;
  }
  for (let i = 0; i < NLIGHT; i++) {
    const d = dir[i], c = col[i];
    if (i < NL) {
      d.copy(lampsAt[i]).sub(at);
      const d2 = d.lengthSq();
      d.divideScalar(Math.sqrt(d2));
      c.copy(U.rLampC.value[i]).multiplyScalar(coneAt(d.y) / (d2 + 4));
    } else { d.set(0, 1, 0); c.setRGB(...FLOOD); }
    sum += (c.r + c.g + c.b) / 3;
  }
  for (const c of col) c.multiplyScalar(BALL / sum);
}
const BALL = 0.94, BALL_DAY = 1.25;

// once a frame, before drawing; flash: how bright the lightning is (0..1)
// height: the picture's, in pixels; wet: is it the rain theme
export function lightFrame(cam, flash, height, wet) {
  U.rDry.value = wet ? 0 : 1;
  cam.updateMatrixWorld();
  U.rPx.value = cam.projectionMatrix.elements[5] * height / 2;
  lampsAt.forEach((p, i) => U.rLamp.value[i].copy(p).applyMatrix4(cam.matrixWorldInverse));
  U.rUp.value.set(0, 1, 0).transformDirection(cam.matrixWorldInverse);
  if (SUN_DIR) U.rSunV.value.copy(SUN_DIR).transformDirection(cam.matrixWorldInverse);
  U.rFlash.value = flash;
  U.rCity.value.set(0, 0, -1).transformDirection(cam.matrixWorldInverse);
  for (const b of bodies) if (b.root.parent) b.frame(cam); else bodies.delete(b);   // (that model is gone)
}

// A player's own head and body stand in the way of the light: up to 3 balls,
// [bone, x, y, z, radius], kept where he is each frame. What lies behind one,
// seen from a lamp, gets little of that lamp.
const NB = 3, bodies = new Set();
export class Body {
  constructor(root) {
    this.root = root;
    this.balls = [];
    this.u = { rBody: { value: Array.from({ length: NB }, () => new THREE.Vector4(0, 0, 0, 0.01)) } };
    bodies.add(this);
  }
  frame(cam) {
    this.root.updateMatrixWorld();
    this.balls.forEach(([bone, x, y, z, r], i) => {
      ball.center.set(x, y, z).applyMatrix4(bone.matrixWorld).applyMatrix4(cam.matrixWorldInverse);
      this.u.rBody.value[i].set(...ball.center.toArray(), r * this.root.scale.x);
    });
  }
}
// OPEN(at, l): how much of the light from direction l gets to here;
// SKY(w): how much of the night's own light does; GAIN: what the lamps are
// turned up by. Players stand out a little more than they would.
const SHADE = {
  player: `
#define GAIN 1.9
uniform vec4 rBody[${NB}];
float rOpen(vec3 at, vec3 l) {
  float o = 1.0;
  for (int k = 0; k < ${NB}; k++) {
    vec3 c = rBody[k].xyz - at;
    float t = dot(c, l), R = rBody[k].w;
    o *= 1.0 - 0.92 * (1.0 - smoothstep(0.55 * R, 1.2 * R, length(c - l * t))) * smoothstep(0.1 * R, 0.9 * R, t);
  }
  return o;
}
#define OPEN(at, l) rOpen(at, l)
#define SKY(w) mix(0.8, 1.7, smoothstep(0.0, 1.3, w.y))
`,
  plain: `
#define GAIN 1.0
#define OPEN(at, l) 1.0
#define SKY(w) 1.0
`,
};

const LAMPS = `
uniform vec3 rLamp[${NL}]; uniform vec3 rLampC[${NL}]; uniform vec3 rUp; uniform float rDry; uniform vec3 rSunV, rSunC;
// dry, the pale ground throws light back up (rNight), and the lamps are
// turned down to match, so nothing is as dark or as bright
#define LAMP_K (1.0 - ${DRY_LAMPS} * rDry)
// where a point the camera sees is on the roof
vec3 rWorld(vec3 at) { return at * mat3(viewMatrix) + cameraPosition; }
// the lamps shine down in a cone, the floodlight only on the court (0..1)
float rCone(vec3 l) { return smoothstep(${CONE[0]}, ${CONE[1]}, dot(l, rUp)); }
float rCourt(vec3 w) { return (1.0 - smoothstep(5.6, 8.2, abs(w.x))) * (1.0 - smoothstep(11.9, 15.5, abs(w.z))); }
const vec3 rFlood = vec3(${FLOOD.join(', ')});
`;
const HEAD = `
uniform vec3 rCity; uniform float rFlash; uniform vec3 rRim;
// the night round the rooftop, blurred by r: dark sky, the city's glow
// along the horizon (most of it from where the city is), and the ground
// below, dark but for the lit court (court: 0..1). k: how much of it all
// gets here; lightning gets everywhere
vec3 rNight(vec3 d, float r, float court, float k) {
  float y = dot(d, rUp);${LOOK ? `
  // by day: the sky above, the sunlit deck below, a brighter haze round the sun
  vec3 dc = mix(vec3(${LOOK.deck.join(', ')}), vec3(${LOOK.sky.join(', ')}), smoothstep(-0.3 - r, 0.3 + r, y));
  dc += rSunC * 0.05 * pow(max(dot(d, rSunV), 0.0), 1.0 + 6.0 * (1.0 - r));
  return dc * mix(1.0, k, 0.5);` : ''}
  vec3 deck = mix(vec3(0.02, 0.017, 0.016), vec3(0.07, 0.058, 0.055), rDry), lit = vec3(0.14, 0.145, 0.19) * (1.0 + 0.45 * rDry);
  vec3 c = mix(mix(deck, lit, court), vec3(0.03, 0.032, 0.07) * (1.0 + 0.6 * rDry), smoothstep(-0.25 - r, 0.25 + r, y));
  float w = 0.09 + 0.5 * r;
  c += vec3(0.22, 0.15, 0.32) * exp(-y * y / (w * w)) * (0.16 / w) * (0.55 + 0.45 * dot(d, rCity));
  return c * k + rFlash * vec3(0.75, 0.8, 1.1) * smoothstep(-0.4, 1.0, y);
}
`;
// Against shimmer: what is brighter than its surroundings and smaller than a
// pixel comes and goes as things move.
// rTurn: how much the surface turns within a pixel (highlights spread by it).
// rFacing: how squarely it faces the eye, never less than the average over a
// pixel at the outline of something of this roundness (m), so that the glow
// at grazing angles fades with distance and is not a thin bright line.
// rCap: a lone very bright sample would outweigh the rest of its pixel. And
// a broken one (not a number: some phones' chips make them where a surface
// is seen edge-on) is black, before the glow pass can spread it (glowGuard
// in glow3d.js).
const CALM = (round) => `
uniform float rPx;
float rTurn(vec3 n) { vec3 a = dFdx(n), b = dFdy(n); return min(0.25 * (dot(a, a) + dot(b, b)), 0.09); }
float rFacing(vec3 n, vec3 at) { return clamp(max(dot(n, normalize(at)), sqrt(at.z / rPx * ${(0.72 / round).toFixed(2)})), 0.0, 1.0); }
vec3 rCap(vec3 c) {
  float s = c.r + c.g + c.b;
  return s > 0.0 && s < 1e6 ? c * min(1.0, 1.6 / max(max(c.r, c.g), max(c.b, 1e-4))) : vec3(0.0);
}
`;
const LIGHT = `
#include <lights_fragment_begin>
vec3 w = rWorld(geometryPosition);
float court = rCourt(w), night = SKY(w);
for (int i = 0; i < ${NL}; i++) {
  vec3 l = rLamp[i] - geometryPosition;
  float d2 = dot(l, l);
  directLight.direction = l / sqrt(d2);
  directLight.color = rLampC[i] * (GAIN * LAMP_K) / (d2 + 4.0) * rCone(directLight.direction) * OPEN(geometryPosition, directLight.direction);
  directLight.visible = true;
  RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
}
directLight.direction = rUp;
directLight.color = rFlood * (GAIN * LAMP_K) * court * OPEN(geometryPosition, rUp);
RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
${LOOK ? `directLight.direction = rSunV;
directLight.color = rSunC * OPEN(geometryPosition, rSunV);
RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);` : ''}
{
  reflectedLight.indirectDiffuse += rNight(geometryNormal, 0.9, court, night) * 1.1 * material.diffuseColor;
  vec3 sp = EnvironmentBRDF(geometryNormal, geometryViewDir, material.specularColor, material.specularF90, material.roughness);
  reflectedLight.indirectSpecular += rNight(reflect(-geometryViewDir, geometryNormal), material.roughness, court, night) * 1.9 * sp;
}
`;
// The light models' cheaper way (Smooth and Balanced): the lamps are summed
// at each corner of the shape, and each pixel gets the sum, with one shine
// from where most of the light comes from. On a plain Lambert material;
// surf is how rough the surface is and how metal.
const SOFT_V = `
{
  vec3 n = normalize(vNormal);
  vLit = vSum = vFrom = vec3(0.0);
  for (int i = 0; i < ${NL}; i++) {
    vec3 l = rLamp[i] - mvPosition.xyz;
    float d2 = dot(l, l);
    l /= sqrt(d2);
    vec3 c = rLampC[i] * (GAIN * LAMP_K) / (d2 + 4.0) * rCone(l) * OPEN(mvPosition.xyz, l);
    vLit += c * max(dot(n, l), 0.0);
    vSum += c;
    vFrom += l * (c.r + c.g + c.b);
  }
  vec3 f = rFlood * (GAIN * LAMP_K) * rCourt(rWorld(mvPosition.xyz)) * OPEN(mvPosition.xyz, rUp);
  vLit += f * max(dot(n, rUp), 0.0);
  vSum += f;
  vFrom += rUp * (f.r + f.g + f.b);${LOOK ? `
  vec3 sc = rSunC * OPEN(mvPosition.xyz, rSunV);
  vLit += sc * max(dot(n, rSunV), 0.0);
  vSum += sc;
  vFrom += rSunV * (sc.r + sc.g + sc.b);` : ''}
}`;
const SOFT = `
{
  vec3 w = rWorld(-vViewPosition), v = normalize(vViewPosition), l = normalize(vFrom + v * 1e-4), h = normalize(l + v);
  float r = max(surf.x, 0.06), a2 = min(r * r * r * r + 2.0 * rTurn(normal), 1.0), nh = max(dot(normal, h), 0.0), lh = max(dot(l, h), 0.1), d = nh * nh * (a2 - 1.0) + 1.0;
  vec3 dif = diffuseColor.rgb * (1.0 - surf.y), f0 = mix(vec3(0.04), diffuseColor.rgb, surf.y);
  float nv = 1.0 - rFacing(normal, vViewPosition), nv2 = nv * nv, court = rCourt(w), night = SKY(w);
  reflectedLight.directDiffuse += dif * (vLit * RECIPROCAL_PI + rNight(normal, 0.9, court, night) * 1.1)
    + f0 * vSum * max(dot(normal, l), 0.0) * a2 / (PI * d * d * 4.0 * lh * lh * (r + 0.5))
    + (f0 + max(vec3(1.0 - r) - f0, 0.0) * nv2 * nv2 * nv) * rNight(reflect(-v, normal), r, court, night) * 1.9 * (1.0 - 0.45 * r);
}
`;
// Fine grain (warts, pores) tiled over a body from three sides, by where
// each point sat on it at rest, so it needs no unwrapping: a height picture
// that tilts the surface and shades the colour
const GRAIN_V = `
varying vec3 vRest; varying vec3 vRestN;
#include <common>`;
const GRAIN_F = `
uniform sampler2D grain; uniform float grainSize, grainBump; varying vec3 vRest; varying vec3 vRestN;
float grainAt() {
  vec3 w = abs(normalize(vRestN)); w *= w; w *= w; w /= w.x + w.y + w.z;
  vec3 p = vRest * grainSize;
  return w.x * texture2D(grain, p.zy).r + w.y * texture2D(grain, p.xz).r + w.z * texture2D(grain, p.xy).r;
}
`;
const GRAIN_N = `
#include <normal_fragment_maps>
{
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1) * faceDirection;
  // (too fine to see from here: it turns into roughness instead)
  float fine = smoothstep(0.005, 0.022, length(fwidth(vRest)) * grainSize);
  // (the last bit: seen edge-on, det can be 0, and nothing can't be made a direction)
  normal = normalize((abs(det) + 1e-9) * normal - sign(det) * grainBump * (1.0 - fine) * (dFdx(gr) * r1 + dFdy(gr) * r2));
  roughnessFactor = min(roughnessFactor + 0.16 * fine, 1.0);
}`;
// A PBR material (three's MeshStandardMaterial settings) lit as above.
// rim: a faint glow round the edge in the character's colour;
// grain: { map, size (tiles across the resting shape), bump (m) }
// round: how round its outline mostly is (m)
// light: the cheaper lighting (SOFT)
// body: the player it is part of (Body); shade: or how else light reaches it
export function litMat(params, { rim = 0x000000, rimK = 0, grain = null, round = 0.1, light = false, body = null, shade = body ? SHADE.player : SHADE.plain } = {}) {
  const { roughness = 1, metalness = 0, ...rest } = params;
  const m = light ? new THREE.MeshLambertMaterial(rest) : new THREE.MeshStandardMaterial(params);
  const c = new THREE.Color(rim).multiplyScalar(rimK);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U, { rRim: { value: c } }, body && body.u);
    if (light) {
      s.uniforms.rSurf = { value: new THREE.Vector2(roughness, metalness) };
      s.vertexShader = LAMPS + 'varying vec3 vLit, vSum, vFrom;\n' + shade + s.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>' + SOFT_V);
      s.fragmentShader = 'varying vec3 vLit, vSum, vFrom; uniform vec2 rSurf; vec2 surf;\n' + s.fragmentShader
        .replace('#include <color_fragment>', 'surf = rSurf;\n#include <color_fragment>')
        .replace('#include <lights_fragment_begin>', SOFT).replace('#include <lights_fragment_maps>', '').replace('#include <lights_fragment_end>', '');
    }
    else s.vertexShader = shade + s.vertexShader;
    s.fragmentShader = LAMPS + HEAD + shade + CALM(round) + s.fragmentShader
      .replace('#include <lights_fragment_begin>', LIGHT)
      .replace('#include <opaque_fragment>', 'float fr = 1.0 - rFacing(normal, vViewPosition);\noutgoingLight = rCap(outgoingLight + rRim * fr * fr * fr);\n#include <opaque_fragment>');
    if (!grain) return;
    Object.assign(s.uniforms, { grain: { value: grain.map }, grainSize: { value: grain.size }, grainBump: { value: grain.bump } });
    s.vertexShader = s.vertexShader.replace('#include <common>', GRAIN_V).replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vRestN = normal;');
    s.fragmentShader = GRAIN_F + s.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat gr = grainAt();\ndiffuseColor.rgb *= 0.72 + 0.5 * gr;')
      .replace('#include <normal_fragment_maps>', light ? '' : GRAIN_N);
  };
  m.customProgramCacheKey = () => 'real3d' + (grain ? '-grain' : '') + (light ? '-light' : '') + (body ? '-body' : '');
  return m;
}

// ---------------- thin lights ----------------
// The glowing dots and trims are thinner than a pixel from across the net,
// and would blink as they move. thicken() notes how each corner sits round
// the middle of its dot or strip; glowMat() then draws them no thinner than
// a couple of pixels, with soft sides, and as much fainter as they are wider
// than they should be. unit: metres to one step of the shape's own size
export function thicken(geo, unit) {
  const p = geo.attributes.position, nor = geo.attributes.normal, n = p.count, ix = geo.index.array;
  const up = Int32Array.from({ length: n }, (_, i) => i), top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < ix.length; i += 3) { up[top(ix[i])] = top(ix[i + 1]); up[top(ix[i + 2])] = top(ix[i + 1]); }
  const sets = {}, P = [], N = [], v = new THREE.Vector3(), mid = new THREE.Vector3(), along = new THREE.Vector3(), out = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    (sets[top(i)] || (sets[top(i)] = [])).push(i);
    P.push(new THREE.Vector3().fromBufferAttribute(p, i).multiplyScalar(unit)); N.push(new THREE.Vector3().fromBufferAttribute(nor, i));
  }
  const thin = new Float32Array(n * 4), mean = (o, s, of) => { o.set(0, 0, 0); for (const i of s) o.add(of[i]); return o.divideScalar(s.length); };
  for (const s of Object.values(sets)) {
    mean(mid, s, P);
    const dot = s.every((i) => P[i].distanceTo(mid) < 0.02);
    let r = 0;
    const at = s.map((i) => {
      if (dot) return P[i].clone().sub(mid);
      // a strip: from the middle of the stretch round here, straight across
      // (not along it, and not out from the body it lies on)
      mean(out, s.filter((j) => P[j].distanceTo(P[i]) < 0.017), N).normalize();
      const near = s.filter((j) => P[j].distanceTo(P[i]) < 0.05 && N[j].dot(out) > 0.3);
      if (!near.length) return new THREE.Vector3();
      mean(mid, near, P);
      let far = 0;
      for (const j of near) { v.copy(P[j]).sub(P[i]); if (v.lengthSq() > far) { far = v.lengthSq(); along.copy(v); } }
      along.addScaledVector(out, -along.dot(out)).normalize();
      v.copy(P[i]).sub(mid);
      return v.addScaledVector(along, -v.dot(along)).addScaledVector(out, -v.dot(out)).clampLength(0, 0.008).clone();
    });
    for (const a of at) r = Math.max(r, a.length());
    s.forEach((i, k) => thin.set([...at[k].divideScalar(r || 1).toArray(), dot ? r : -r], i * 4));
  }
  geo.setAttribute('thin', new THREE.BufferAttribute(thin, 4));
}
export function glowMat(unit, params) {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, ...params });
  m.onBeforeCompile = (s) => {
    s.uniforms.rPx = U.rPx;
    // (as far off as the figure's feet are)
    s.vertexShader = 'uniform float rPx; attribute vec4 thin; varying vec4 vThin;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float r = max(abs(thin.w), 0.001), wide = max(1.0, 1.3 * -modelViewMatrix[3].z / (rPx * r));
      transformed += thin.xyz * r * (wide - 1.0) / ${unit.toFixed(4)};
      vThin = vec4(thin.xyz, thin.w > 0.0 ? wide * wide * 0.5 : wide * 0.67);`);
    s.fragmentShader = 'varying vec4 vThin;\n' + s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      diffuseColor.a *= mix(1.0, min(1.0, max(0.0, 1.0 - dot(vThin.xyz, vThin.xyz)) / vThin.w), clamp(vThin.w * 2.0 - 1.4, 0.0, 1.0));`);
  };
  m.customProgramCacheKey = () => 'real3d-thin' + unit.toFixed(4);
  return m;
}

// ---------------- the shadows ----------------
// A patch of ground for each player and lamp, its long side pointing away
// from the lamp: BACK behind the feet, as far ahead as a raised racket's
// shadow reaches (place), WIDE across. The outline is thrown flat on the
// ground from the lamp's position, seen from straight above, into one cell of
// a 2 x 2 picture.
const CELL = 256, BACK = 1.4, WIDE = 3.8;
const at4 = new THREE.Vector4(), ball = new THREE.Sphere();
// how far the shape reaches from each bone that carries it (m; -1: nothing hangs on it)
function reach({ geometry: { attributes: { position, skinIndex, skinWeight } }, skeleton: { boneInverses } }) {
  const out = boneInverses.map(() => -1), v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) for (let k = 0; k < 4; k++) {
    if (skinWeight.getComponent(i, k) < 0.3) continue;
    const b = skinIndex.getComponent(i, k);
    out[b] = Math.max(out[b], v.fromBufferAttribute(position, i).applyMatrix4(boneInverses[b]).length());
  }
  return out;
}
const BLACK = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, fog: false, toneMapped: false, depthTest: false, depthWrite: false });
const PATCH = (() => {   // metres across x, 0..1 along z (the shader stretches it); uv in the cell
  const g = new THREE.BufferGeometry();
  const w = WIDE / 2;
  g.setAttribute('position', new THREE.Float32BufferAttribute([-w, 0, 0, w, 0, 0, -w, 0, 1, w, 0, 1], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  return g;
})();

export class LampShadows {
  constructor(scene) {
    this.soft = true;              // softer edges (not at Smooth and Balanced)
    this.rt = new THREE.WebGLRenderTarget(CELL * 2, CELL * 2, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    this.rt.scissorTest = true;
    this.cam = new THREE.Camera();
    this.cam.matrixAutoUpdate = this.cam.matrixWorldAutoUpdate = false;
    this.cells = [0, 1, 2, 3].map((i) => {
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { map: { value: this.rt.texture }, cell: { value: new THREE.Vector2((i % 2) * 0.5, i > 1 ? 0.5 : 0) }, k: { value: 0 }, len: { value: 1 }, soft: { value: 1 }, box: { value: new THREE.Vector4(0, 0, 1, 1) } },
        vertexShader: `uniform float len; uniform vec4 box; varying vec2 vUv;
          void main() { vUv = mix(box.xy, box.zw, uv); gl_Position = projectionMatrix * modelViewMatrix * vec4((vUv.x - 0.5) * ${WIDE.toFixed(1)}, 0.0, vUv.y * len - ${BACK.toFixed(1)}, 1.0); }`,
        // Sharp at the feet, softer the further it falls (a lamp head is
        // wide), from the picture's blurred copies
        fragmentShader: `uniform sampler2D map; uniform vec2 cell; uniform float k, len, soft; varying vec2 vUv;
          float at(vec2 p, float lod) { return textureLod(map, cell + clamp(p, 0.012, 0.988) * 0.5, lod).r; }
          void main() {
            // (most of the patch is empty ground: one look at a tiny copy settles it)
            if (at(vUv, 4.0) < 0.004) discard;
            float far = max(0.0, vUv.y * len - ${BACK.toFixed(1)}), r = 0.018 + 0.024 * far, lod = 0.4 + 0.55 * far;
            vec2 s = r / vec2(${WIDE.toFixed(1)}, len);
            float a = soft < 0.5 ? at(vUv, lod + 0.9)
              : (at(vUv + s * vec2(1.0, 0.4), lod) + at(vUv + s * vec2(-0.4, 1.0), lod) + at(vUv + s * vec2(-1.0, -0.4), lod) + at(vUv + s * vec2(0.4, -1.0), lod)) * 0.25;
            vec2 e = smoothstep(0.0, 0.06, vUv) * smoothstep(0.0, 0.06, 1.0 - vUv);
            gl_FragColor = vec4(0.006, 0.004, 0.014, a * k * e.x * e.y);
            #include <colorspace_fragment>
          }`,
      });
      const mesh = new THREE.Mesh(PATCH, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      return { mesh, view: new THREE.Matrix4(), proj: new THREE.Matrix4(), i };
    });
    this.casters = [null, null];   // a scene of stand-ins for each player
  }

  // the parts of a player that throw the shadow: they share its shapes
  setModel(pi, model) {
    const s = new THREE.Scene();
    s.matrixWorldAutoUpdate = false;
    s.userData.pairs = [];
    s.userData.root = model.root;
    model.root.traverse((o) => {
      if (!o.isMesh || !o.userData.casts) return;
      const c = o.isSkinnedMesh ? new THREE.SkinnedMesh(o.geometry, BLACK) : o.isInstancedMesh ? new THREE.InstancedMesh(o.geometry, BLACK, 0) : new THREE.Mesh(o.geometry, BLACK);
      if (o.isSkinnedMesh) { c.skeleton = o.skeleton; c.bindMatrix = o.bindMatrix; c.bindMatrixInverse = o.bindMatrixInverse; }
      if (o.isInstancedMesh) { c.instanceMatrix = o.instanceMatrix; c.count = o.count; }
      c.matrixWorld = o.matrixWorld;
      c.matrixAutoUpdate = c.matrixWorldAutoUpdate = false;
      c.frustumCulled = false;
      s.add(c);
      s.userData.pairs.push([o, c]);
    });
    this.casters[pi] = s;
  }

  // The part of the patch (box, 0..1 each way) that player's shadow falls on:
  // round where each bone and the racket are thrown, with room for the body
  // on them and for the soft edge. The rest of the patch is empty ground,
  // and close to the camera there is a lot of it to go through.
  bound(c, s) {
    const u = c.mesh.material.uniforms, len = u.len.value, h = c.view.elements[15];
    let a0 = WIDE, a1 = -WIDE, b0 = len, b1 = -BACK;
    const add = (x, y, z, r) => {
      for (const up of [y - r, y + r]) {
        at4.set(x, Math.max(0, up), z, 1).applyMatrix4(c.view);
        const a = at4.x / at4.w, b = at4.y / at4.w, m = r * h / at4.w + 0.08 + 0.05 * Math.max(0, b);
        a0 = Math.min(a0, a - m); a1 = Math.max(a1, a + m); b0 = Math.min(b0, b - m); b1 = Math.max(b1, b + m);
      }
    };
    for (const [o] of s.userData.pairs) {
      if (o.isSkinnedMesh) {
        const far = o.userData.reach || (o.userData.reach = reach(o)), k = s.userData.root.scale.x;
        o.skeleton.bones.forEach(({ matrixWorld: { elements: e } }, i) => { if (far[i] >= 0) add(e[12], e[13], e[14], far[i] * k); });
      } else {
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        ball.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
        add(ball.center.x, ball.center.y, ball.center.z, ball.radius);
      }
    }
    const to = (v) => Math.min(1, Math.max(0, v));
    u.box.value.set(to(a0 / WIDE + 0.5), to((b0 + BACK) / len), to(a1 / WIDE + 0.5), to((b1 + BACK) / len));
  }

  hide(pi) { for (let j = 0; j < 2; j++) this.cells[pi * 2 + j].mesh.visible = false; }

  // where player pi's shadows fall this frame, feet at pos (three.js
  // metres): from the two strongest lamps there
  place(pi, pos) {
    if (LOOK) return this.placeSun(pi, pos);
    // each lamp's light on the ground at the feet. A shadow fades out as the
    // third brightest lamp catches up, so it never jumps between lamps
    const e = lampsAt.map((p, i) => {
      const d2 = (p.x - pos.x) ** 2 + (p.z - pos.z) ** 2 + p.y * p.y;
      const c = p.y / Math.sqrt(d2);
      return { p, e: power[i] * c * coneAt(c) / (d2 + 4) };
    }).sort((a, b) => b.e - a.e);
    const sum = e.reduce((a, b) => a + b.e, 0) + AMBIENT * (1 + 0.5 * U.rDry.value);
    for (let j = 0; j < 2; j++) {
      const c = this.cells[pi * 2 + j], { p, e: el } = e[j];
      const fade = Math.min(1, Math.max(0, (el - e[2].e) / (0.25 * el)));
      c.mesh.material.uniforms.k.value = Math.min(0.85, 2.1 * el / sum) * fade;
      c.mesh.material.uniforms.soft.value = this.soft ? 1 : 0;
      c.mesh.visible = fade > 0.01;
      const len = BACK + Math.min(5, 1.7 + 0.5 * Math.hypot(pos.x - p.x, pos.z - p.z));
      c.mesh.material.uniforms.len.value = len;
      const yaw = Math.atan2(pos.x - p.x, pos.z - p.z);   // +z of the patch points away from the lamp
      c.mesh.position.set(pos.x, 0.013 - j * 0.001, pos.z);
      c.mesh.rotation.y = yaw;
      // thrown from the lamp on to the ground (y = 0), then into the patch's own frame
      const M = c.view, s = Math.sin(yaw), k = Math.cos(yaw), h = p.y;
      // ground point g = (q - o) of world q: X = (h x - y lx) / (h - y), the same for Z
      // patch: a = X' cos - Z' sin (across), b = X' sin + Z' cos (along), from the feet
      const fx = pos.x, fz = pos.z;
      M.set(
        k * h, -(k * p.x - s * p.z) + (k * fx - s * fz), -s * h, -h * (k * fx - s * fz),
        s * h, -(s * p.x + k * p.z) + (s * fx + k * fz), k * h, -h * (s * fx + k * fz),
        0, 0, 0, 0,
        0, -1, 0, h);
      // across -WIDE/2..WIDE/2, along -BACK..len - BACK, to -1..1
      c.proj.set(
        2 / WIDE, 0, 0, 0,
        0, 2 / len, 0, -1 + 2 * BACK / len,
        0, 0, 0, 0,
        0, 0, 0, 1);
    }
  }

  // by day: one shadow, thrown by the sun (a lamp very far off that way)
  placeSun(pi, pos) {
    const far = 4000, p = SUN_DIR.clone().multiplyScalar(far).add(new THREE.Vector3(pos.x, 0, pos.z));
    const save = lampsAt, savePow = power;
    lampsAt = [p, p, p]; power = [1, 0, 0];
    const c = this.cells[pi * 2], other = this.cells[pi * 2 + 1];
    other.mesh.visible = false;
    c.mesh.material.uniforms.k.value = LOOK.el < 30 ? 0.62 : 0.7;
    c.mesh.material.uniforms.soft.value = this.soft ? 1 : 0;
    c.mesh.visible = true;
    const len = BACK + Math.min(8, 2.1 / Math.tan(THREE.MathUtils.degToRad(LOOK.el)) + 0.4);
    c.mesh.material.uniforms.len.value = len;
    const yaw = Math.atan2(pos.x - p.x, pos.z - p.z);
    c.mesh.position.set(pos.x, 0.013, pos.z);
    c.mesh.rotation.y = yaw;
    const M = c.view, s = Math.sin(yaw), k = Math.cos(yaw), h = p.y, fx = pos.x, fz = pos.z;
    M.set(
      k * h, -(k * p.x - s * p.z) + (k * fx - s * fz), -s * h, -h * (k * fx - s * fz),
      s * h, -(s * p.x + k * p.z) + (s * fx + k * fz), k * h, -h * (s * fx + k * fz),
      0, 0, 0, 0,
      0, -1, 0, h);
    c.proj.set(2 / WIDE, 0, 0, 0, 0, 2 / len, 0, -1 + 2 * BACK / len, 0, 0, 0, 0, 0, 0, 0, 1);
    lampsAt = save; power = savePow;
  }

  // draw the outlines (after the models have moved, before the view)
  render(gl) {
    const on = this.cells.filter((c) => c.mesh.visible && this.casters[c.i >> 1]);
    if (!on.length) return;
    const was = gl.getRenderTarget(), auto = gl.autoClear, col = gl.getClearColor(new THREE.Color()), al = gl.getClearAlpha();
    gl.setClearColor(0x000000, 1);
    gl.autoClear = false;
    const { rt, cam } = this;
    rt.viewport.set(0, 0, CELL * 2, CELL * 2); rt.scissor.copy(rt.viewport);
    // (the blurred copies are made once, after the last cell)
    rt.texture.generateMipmaps = false;
    gl.setRenderTarget(rt);
    gl.clear(true, false, false);
    // (where the bodies are now, not where they were drawn last frame)
    for (const s of new Set(on.map((c) => this.casters[c.i >> 1]))) s.userData.root.updateMatrixWorld();
    on.forEach((c, n) => {
      const s = this.casters[c.i >> 1];
      for (const [o, d] of s.userData.pairs) { d.visible = o.visible || !!o.userData.castOnly; if (o.isInstancedMesh) d.count = o.count; }
      rt.viewport.set((c.i % 2) * CELL, c.i > 1 ? CELL : 0, CELL, CELL); rt.scissor.copy(rt.viewport);
      this.bound(c, s);
      cam.matrixWorldInverse.copy(c.view);
      cam.projectionMatrix.copy(c.proj);
      if (n === on.length - 1) rt.texture.generateMipmaps = true;
      gl.setRenderTarget(rt);
      gl.render(s, cam);
    });
    gl.setRenderTarget(was);
    gl.setClearColor(col, al);
    gl.autoClear = auto;
  }
}
