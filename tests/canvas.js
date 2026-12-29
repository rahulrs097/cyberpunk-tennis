// A canvas for the drawing tests that only checks what it's told to draw:
// every number given to the canvas has to be one; counts the calls
function fakeCanvas() {
  const seen = { calls: 0, bad: [], x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  const grad = { addColorStop() {} };
  const ctx = new Proxy({ globalAlpha: 1 }, {
    get(o, k) {
      if (k in o) return o[k];
      return (...a) => {
        seen.calls++;
        if (a.some((v) => typeof v === 'number' && !Number.isFinite(v))) seen.bad.push(`${String(k)}(${a})`);
        if (k === 'ellipse' || k === 'arc') { const r = k === 'arc' ? a[2] : Math.min(a[2], a[3]); if (r < 0) seen.bad.push(`${k} radius ${r}`); }
        if (k === 'lineTo' || k === 'moveTo') { seen.x0 = Math.min(seen.x0, a[0]); seen.x1 = Math.max(seen.x1, a[0]); seen.y0 = Math.min(seen.y0, a[1]); seen.y1 = Math.max(seen.y1, a[1]); }
        return /Gradient/.test(String(k)) ? grad : undefined;
      };
    },
    set(o, k, v) { if (typeof v === 'number' && !Number.isFinite(v)) seen.bad.push(`${String(k)} = ${v}`); o[k] = v; return true; },
  });
  return { ctx, seen };
}
module.exports = { fakeCanvas };
