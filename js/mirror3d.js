// The 3D players mirrored in Rain 3D's puddles (every level but Smooth).
//
// What still water shows is the scene seen from as far below the ground as
// the camera is above it. So each player is drawn once more from there, cut
// out close into a small picture (no larger than it shows on the screen), and
// the ground's shader looks a puddle's pixels up in it (groundMaterial in
// render3d.js). A player with no puddle where the
// reflection would fall isn't drawn again at all, which is most of the time.
import * as THREE from 'three';
import { lightFrame } from './real3d.js';

export const MIRRORED = 1;      // the layer of what is seen in puddles
const W = 224, H = 448;         // each player's picture, at most (pixels)
const WIDE = 1.35, TALL = 2.75; // room for a player, racket and all (m; to each side, and up)
const v = new THREE.Vector3(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3(), crop = new THREE.Matrix4();

export class PuddleMirror {
  constructor(scene) {
    this.scene = scene;
    this.rt = new THREE.WebGLRenderTarget(W * 2, H, { type: THREE.HalfFloatType });
    this.rt.scissorTest = true;
    this.cam = new THREE.PerspectiveCamera();
    this.cam.matrixAutoUpdate = false;
    this.cam.layers.set(MIRRORED);
    // (the stand-in scenery's lights too: when the set of lights changes from
    // one drawing to the next, three.js looks every lit material over again)
    scene.traverse((o) => { if (o.isLight) o.layers.enable(MIRRORED); });
    this.whole = new THREE.Matrix4();   // the uncut view from below
    // for the ground: world to picture, and each player's part of the
    // screen [left, bottom, width, height] (0..1; no width: none), and how
    // much of its half of the picture is used
    this.uniforms = { mirror: { value: this.rt.texture }, mirrorVP: { value: new THREE.Matrix4() }, mirrorBox: { value: [new THREE.Vector4(), new THREE.Vector4()] }, mirrorFit: { value: [new THREE.Vector2(1, 1), new THREE.Vector2(1, 1)] }, mirrorOn: { value: 0 } };
  }

  // the camera below the ground, looking up as cam looks down (its picture
  // is flipped left to right, so it stays a camera and not a mirror)
  from(cam) {
    const c = this.cam;
    cam.matrixWorld.extractBasis(x, y, z);
    x.y = -x.y; y.y = -y.y; z.y = -z.y;
    c.matrix.makeBasis(x.negate(), y, z).setPosition(cam.position.x, -cam.position.y, cam.position.z);
    c.matrixWorldNeedsUpdate = true;
    c.updateMatrixWorld();
    this.whole.copy(cam.projectionMatrix);
    this.whole.elements[8] *= -1;
    this.uniforms.mirrorVP.value.multiplyMatrices(this.whole, c.matrixWorldInverse);
  }

  // the part of the picture round a player at `at`, into box (0..1): is any of it in view
  bound(at, box) {
    let x0 = 1, x1 = -1, y0 = 1, y1 = -1;
    for (let i = 0; i < 8; i++) {
      v.set(at.x + (i & 1 ? WIDE : -WIDE), i & 2 ? TALL : 0, at.z + (i & 4 ? WIDE : -WIDE)).applyMatrix4(this.cam.matrixWorldInverse);
      if (v.z > -0.5) return false;   // (beside or behind the camera)
      v.applyMatrix4(this.whole);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
    }
    x0 = Math.max(x0, -1); x1 = Math.min(x1, 1); y0 = Math.max(y0, -1); y1 = Math.min(y1, 1);
    box.set(x0 * 0.5 + 0.5, y0 * 0.5 + 0.5, (x1 - x0) * 0.5, (y1 - y0) * 0.5);
    return box.z > 0.002 && box.w > 0.002;
  }

  // roots: the players' models (null: not to be seen); puddleAt(x, z): is
  // there water; flash: how bright the lightning is (0..1)
  render(gl, cam, roots, puddleAt, flash) {
    const u = this.uniforms, on = [];
    this.from(cam);
    roots.forEach((root, i) => {
      const box = u.mirrorBox.value[i];
      if (root && wetBelow(root.position, cam.position, puddleAt) && this.bound(root.position, box)) on.push(i);
      else box.set(0, 0, 0, 0);
    });
    u.mirrorOn.value = on.length ? 1 : 0;
    if (!on.length) return;
    const { rt, scene } = this, was = gl.getRenderTarget(), auto = gl.autoClear, col = gl.getClearColor(new THREE.Color()), al = gl.getClearAlpha(), world = scene.matrixWorldAutoUpdate;
    scene.matrixWorldAutoUpdate = false;
    rt.viewport.set(0, 0, W * 2, H); rt.scissor.copy(rt.viewport);
    gl.setClearColor(0x000000, 0);
    gl.setRenderTarget(rt);
    gl.clear(true, true, false);
    gl.autoClear = false;
    for (const i of on) {
      const b = u.mirrorBox.value[i], sx = 1 / b.z, sy = 1 / b.w;
      crop.set(sx, 0, 0, (1 - 2 * b.x) * sx - 1, 0, sy, 0, (1 - 2 * b.y) * sy - 1, 0, 0, 1, 0, 0, 0, 0, 1);
      this.cam.projectionMatrix.multiplyMatrices(crop, this.whole);
      roots.forEach((r, j) => { if (r && j !== i) r.visible = false; });
      const w = Math.min(W, Math.ceil(b.z * gl.domElement.width)), h = Math.min(H, Math.ceil(b.w * gl.domElement.height));
      u.mirrorFit.value[i].set(w / W, h / H);
      rt.viewport.set(i * W, 0, w, h); rt.scissor.copy(rt.viewport);
      lightFrame(this.cam, flash, h, true);   // (it moves the models' parts too)
      gl.setRenderTarget(rt);
      gl.render(scene, this.cam);
      for (const r of roots) if (r) r.visible = true;
    }
    scene.matrixWorldAutoUpdate = world;
    gl.setRenderTarget(was);
    gl.setClearColor(col, al);
    gl.autoClear = auto;
  }
}

// Is there a puddle anywhere the reflection of a player at `at` can fall?
// Seen from eye, a point h up is mirrored in the ground on the way from the
// feet to under the eye, h / (h + the eye's height) of it along.
function wetBelow(at, eye, puddleAt) {
  const dx = eye.x - at.x, dz = eye.z - at.z, d = Math.hypot(dx, dz) || 1, far = TALL / (TALL + eye.y);
  const n = Math.max(2, Math.ceil(d * far / 0.25));
  for (let i = 0; i <= n; i++) for (let k = -4; k <= 4; k++) {
    const t = (i / n) * far, s = (k / 4) * WIDE * (1 - t);
    if (puddleAt(at.x + dx * t - (dz / d) * s, at.z + dz * t + (dx / d) * s)) return true;
  }
  return false;
}
