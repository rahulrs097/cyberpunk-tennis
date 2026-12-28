// The little 3D maths the players' movement needs (js/rig3d.js): vectors,
// turns and one frame of reference, worked out and named as in three.js
// (MIT licence, vendor/three/LICENSE), so the same rig moves the 3D models
// and the 2D drawings (js/people2d.js) without loading three.js for those.
// three.js reads these like its own: it only looks at x, y, z, w and elements.

export class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  subVectors(a, b) { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  divideScalar(s) { return this.multiplyScalar(1 / s); }
  dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
  crossVectors(a, b) {
    const ax = a.x, ay = a.y, az = a.z, bx = b.x, by = b.y, bz = b.z;
    this.x = ay * bz - az * by; this.y = az * bx - ax * bz; this.z = ax * by - ay * bx;
    return this;
  }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  length() { return Math.sqrt(this.lengthSq()); }
  normalize() { return this.divideScalar(this.length() || 1); }
  distanceTo(v) { const x = this.x - v.x, y = this.y - v.y, z = this.z - v.z; return Math.sqrt(x * x + y * y + z * z); }
  lerp(v, t) { this.x += (v.x - this.x) * t; this.y += (v.y - this.y) * t; this.z += (v.z - this.z) * t; return this; }
  lerpVectors(a, b, t) { this.x = a.x + (b.x - a.x) * t; this.y = a.y + (b.y - a.y) * t; this.z = a.z + (b.z - a.z) * t; return this; }
  applyQuaternion(q) {
    const vx = this.x, vy = this.y, vz = this.z, qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
    this.x = vx + qw * tx + qy * tz - qz * ty;
    this.y = vy + qw * ty + qz * tx - qx * tz;
    this.z = vz + qw * tz + qx * ty - qy * tx;
    return this;
  }
  applyAxisAngle(axis, angle) { return this.applyQuaternion(TURN.setFromAxisAngle(axis, angle)); }
  applyMatrix4(m) {
    const { x, y, z } = this, e = m.elements;
    this.x = e[0] * x + e[4] * y + e[8] * z + e[12];
    this.y = e[1] * x + e[5] * y + e[9] * z + e[13];
    this.z = e[2] * x + e[6] * y + e[10] * z + e[14];
    return this;
  }
}

export class Quaternion {
  constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; }
  set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; }
  copy(q) { return this.set(q.x, q.y, q.z, q.w); }
  invert() { this.x *= -1; this.y *= -1; this.z *= -1; return this; }
  normalize() {
    let l = Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z + this.w * this.w);
    if (l === 0) return this.set(0, 0, 0, 1);
    l = 1 / l;
    return this.set(this.x * l, this.y * l, this.z * l, this.w * l);
  }
  times(a, b) {
    const ax = a.x, ay = a.y, az = a.z, aw = a.w, bx = b.x, by = b.y, bz = b.z, bw = b.w;
    return this.set(ax * bw + aw * bx + ay * bz - az * by, ay * bw + aw * by + az * bx - ax * bz, az * bw + aw * bz + ax * by - ay * bx, aw * bw - ax * bx - ay * by - az * bz);
  }
  multiply(q) { return this.times(this, q); }
  premultiply(q) { return this.times(q, this); }
  setFromAxisAngle(axis, angle) {
    const s = Math.sin(angle / 2);
    return this.set(axis.x * s, axis.y * s, axis.z * s, Math.cos(angle / 2));
  }
  // (in the order YXZ: the body's turn, then its pitch, then its roll)
  setFromEuler(e) {
    const c1 = Math.cos(e.x / 2), c2 = Math.cos(e.y / 2), c3 = Math.cos(e.z / 2), s1 = Math.sin(e.x / 2), s2 = Math.sin(e.y / 2), s3 = Math.sin(e.z / 2);
    return this.set(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3);
  }
  setFromRotationMatrix(m) {
    const e = m.elements, m11 = e[0], m12 = e[4], m13 = e[8], m21 = e[1], m22 = e[5], m23 = e[9], m31 = e[2], m32 = e[6], m33 = e[10], tr = m11 + m22 + m33;
    if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); return this.set((m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s); }
    if (m11 > m22 && m11 > m33) { const s = 2 * Math.sqrt(1 + m11 - m22 - m33); return this.set(0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s); }
    if (m22 > m33) { const s = 2 * Math.sqrt(1 + m22 - m11 - m33); return this.set((m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s); }
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    return this.set((m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s);
  }
  // the shortest turn from one direction (length 1) to another
  setFromUnitVectors(a, b) {
    let r = a.x * b.x + a.y * b.y + a.z * b.z + 1;
    if (r < Number.EPSILON) { r = 0; if (Math.abs(a.x) > Math.abs(a.z)) this.set(-a.y, a.x, 0, r); else this.set(0, -a.z, a.y, r); }
    else this.set(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x, r);
    return this.normalize();
  }
  slerp(q, t) {
    if (t === 0) return this;
    if (t === 1) return this.copy(q);
    const { x, y, z, w } = this;
    let c = w * q.w + x * q.x + y * q.y + z * q.z;
    const sg = c < 0 ? -1 : 1;
    c *= sg;
    if (c >= 1) return this;
    const s2 = 1 - c * c;
    let a = 1 - t, b = t * sg;
    if (s2 > Number.EPSILON) { const s = Math.sqrt(s2), h = Math.atan2(s, c); a = Math.sin((1 - t) * h) / s; b = Math.sin(t * h) / s * sg; }
    this.set(x * a + q.x * b, y * a + q.y * b, z * a + q.z * b, w * a + q.w * b);
    return s2 > Number.EPSILON ? this : this.normalize();
  }
  slerpQuaternions(a, b, t) { return this.copy(a).slerp(b, t); }
}
const TURN = new Quaternion();

export class Euler {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
}

// (elements down the columns, as in three.js; no perspective)
export class Matrix4 {
  constructor() { this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
  makeBasis(x, y, z) {
    const e = this.elements;
    e[0] = x.x; e[1] = x.y; e[2] = x.z; e[4] = y.x; e[5] = y.y; e[6] = y.z; e[8] = z.x; e[9] = z.y; e[10] = z.z;
    e[12] = e[13] = e[14] = 0;
    return this;
  }
  compose(p, q, s) {
    const e = this.elements, { x, y, z, w } = q, x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    e[0] = (1 - (yy + zz)) * s.x; e[1] = (xy + wz) * s.x; e[2] = (xz - wy) * s.x;
    e[4] = (xy - wz) * s.y; e[5] = (1 - (xx + zz)) * s.y; e[6] = (yz + wx) * s.y;
    e[8] = (xz + wy) * s.z; e[9] = (yz - wx) * s.z; e[10] = (1 - (xx + yy)) * s.z;
    e[12] = p.x; e[13] = p.y; e[14] = p.z;
    return this;
  }
  makeRotationFromEuler(r) { return this.compose(ZERO, TURN.setFromEuler(r), ONE); }
}
const ZERO = new Vector3(), ONE = new Vector3(1, 1, 1);

// A place, a turn and a size: a body part, or a player on the court
export class Group {
  constructor() {
    this.position = new Vector3(); this.rotation = new Euler(); this.scale = new Vector3(1, 1, 1);
    this.quaternion = new Quaternion(); this.matrix = new Matrix4();
  }
  // (rotation is what's set; quaternion follows it here)
  updateMatrix() { this.matrix.compose(this.position, this.quaternion.setFromEuler(this.rotation), this.scale); }
  updateMatrixWorld() { this.updateMatrix(); }
  localToWorld(v) { return v.applyMatrix4(this.matrix); }
  worldToLocal(v) {
    v.x -= this.position.x; v.y -= this.position.y; v.z -= this.position.z;
    const { x, y, z, w } = this.quaternion;
    v.applyQuaternion(BACK.set(-x, -y, -z, w));
    v.x /= this.scale.x; v.y /= this.scale.y; v.z /= this.scale.z;
    return v;
  }
}
const BACK = new Quaternion();
