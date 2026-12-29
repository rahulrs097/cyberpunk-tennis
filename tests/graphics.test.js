// Auto graphics (render.js): which level and shadows it picks on phones of
// different speeds. A pretend phone says how long each look takes to draw.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadEngine } = require('./engine.js');

// look(quality, shadows) -> seconds a frame takes; wait: seconds each new set of models takes to load
function phone(look, { theme = 'rain', chars3d = true, saved, wait = 0, cores = 8 } = {}) {
  const store = saved ? { 'ct.autoGfx': JSON.stringify(saved) } : {};
  let now = 0, set = null, from = 0;
  const canvas = () => ({ getContext: () => ({}), addEventListener() {}, style: {} });
  const CT = loadEngine(1, {
    document: { createElement: canvas, hidden: false, baseURI: 'http://x/' }, location: { search: '' }, navigator: { hardwareConcurrency: cores, deviceMemory: 8 },
    screen: { width: 412, height: 915 }, devicePixelRatio: 2.6, performance: { now: () => now * 1000 }, URL, Image: class {},
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
  }, ['render.js', 'scene2d.js']);
  const r = CT.createRenderer(canvas()), seen = [];
  r.three = { ready: true, loaded: () => true, settled: () => { const s = r.quality < 2; if (s !== set) { set = s; from = now; } return now - from >= wait; } };
  r.onAuto = () => { const l = `${r.quality}${r.lampShadows ? 's' : ''}`; if (seen[seen.length - 1] !== l) seen.push(l); };
  CT.setQuality(r, 'auto');
  r.chars3d = chars3d;
  CT.setTheme(r, theme);
  seen.length = 0; r.onAuto();
  const run = (secs, g) => { for (const end = now + secs; now < end;) { const dt = look(r.quality, !!r.lampShadows, now); now += dt; CT.watchFrameRate(r, Math.min(dt, 0.1), 0.004, g); } };
  const test_ = () => { const t0 = now; while (r.calib && now - t0 < 30) run(0.05); return now - t0; };
  return { CT, r, seen, run, test: test_, saved: () => Object.values(JSON.parse(store['ct.autoGfx'] || '{}'))[0], store };
}
const at = (p) => `${p.r.quality}${p.r.lampShadows ? 's' : ''}`;
const ms = (table) => (q, s) => table[`${q}${s ? 's' : ''}`] / 1000;

test('a fast phone keeps Sharp with shadows', () => {
  const p = phone(ms({ '2s': 16.7 }));
  assert.ok(p.test() < 2);
  assert.equal(at(p), '2s');
  assert.deepEqual([p.saved().q, p.saved().s], [2, true]);
});

test('Auto drops detail, then the shadows, then the glow, and stops when it runs well', () => {
  const costs = { '2s': 40, '1s': 30, 1: 25, 0: 18 };
  for (const [change, want, seen] of [[{ '1s': 20 }, '1s', ['2s', '1s']], [{ 1: 20 }, '1', ['2s', '1s', '1']], [{}, '0', ['2s', '1s', '1', '0']]]) {
    const p = phone(ms({ ...costs, ...change }));
    assert.ok(p.test() < 8);
    assert.equal(at(p), want);
    assert.deepEqual(p.seen, seen);
    assert.equal(p.saved().s, want.endsWith('s'));
  }
});

test('a very slow phone gets there in fewer steps, before the test times out', () => {
  const p = phone(ms({ '2s': 180, '1s': 130, 1: 110, 0: 70 }));
  assert.ok(p.test() < 8);
  assert.equal(at(p), '0');
  assert.deepEqual(p.seen, ['2s', '1', '0']);
  assert.equal(p.saved().q, 0);
});

test('a screen that only shows 30 frames a second keeps the best look', () => {
  const p = phone(() => 1 / 30);
  assert.ok(p.test() < 8);
  assert.equal(at(p), '2s');
  assert.equal(p.saved().q, 2);
});

test('a look that costs nothing to keep is kept', () => {
  const p = phone(ms({ '2s': 40, '1s': 25, 1: 24.6, 0: 24.4 }));
  p.test();
  assert.equal(at(p), '1s');
});

test('the test waits for the lighter models to load, but not for ever', () => {
  // (until they are here the heavy ones are drawn: timing those would be wrong)
  const p = phone(ms({ '2s': 40, '1s': 18, 1: 18, 0: 18 }), { wait: 1.5 });
  p.test();
  assert.equal(at(p), '1s');
  const q = phone(ms({ '2s': 40, '1s': 18, 1: 18, 0: 18 }), { wait: 1e9 });
  assert.ok(q.test() < 14);
  assert.equal(at(q), '1s');
});

test('without 3D players there are no shadows to drop', () => {
  for (const o of [{ chars3d: false }, { theme: 'cyberpunk' }]) {
    const p = phone(ms({ '2s': 40, '1s': 30, '0s': 25 }), o);
    p.test();
    assert.deepEqual(p.seen, ['2s', '1s', '0s']);
  }
});

test('the remembered choice comes back with its shadows, without a test', () => {
  const slot = 'rain+3ds+share 412x915@2.6';
  const p = phone(ms({ 1: 18 }), { saved: { [slot]: { q: 1, s: false, at: Date.now() } } });
  assert.equal(p.r.calib, null);
  assert.equal(at(p), '1');
  assert.ok(phone(ms({ '2s': 18 }), { saved: { [slot]: { q: 1, s: false, at: Date.now() - 20 * 864e5 } } }).r.calib, 'too old: tested again');
});

test('in a match Auto only steps down between points', () => {
  const p = phone((q, s, now) => (now < 5 ? 0.0167 : q === 2 ? 0.05 : s ? 0.032 : 0.02));
  const rally = { phase: 'rally', control: ['human', 'cpu'] }, between = { phase: 'point', control: ['human', 'cpu'] };
  p.test();
  p.run(5, rally);
  p.run(20, rally);
  assert.equal(at(p), '2s');
  p.run(0.2, between);
  assert.equal(at(p), '1s');
  // still under 36 fps: tries it without shadows after the next rally, and keeps that
  p.run(15, rally);
  assert.equal(at(p), '1s');
  p.run(0.2, between);
  p.run(8, rally);
  assert.equal(at(p), '1');
  assert.deepEqual([p.saved().q, p.saved().s], [1, false]);
});

test('if no step helps in play, the look comes back and is left alone', () => {
  const p = phone((q, s, now) => (now < 4 ? 0.0167 : 0.0333));
  p.test();
  p.run(40);
  assert.equal(at(p), '2s');
  assert.deepEqual(p.seen, ['2s', '1s', '1', '0', '2s']);
});

test('a level picked by hand is left alone', () => {
  const p = phone(ms({ '2s': 60, 2: 60 }));
  p.CT.setQuality(p.r, 2);
  p.r.lampShadows = false;
  p.run(20);
  assert.equal(at(p), '2');
});

// (it used to stop shrinking part of the way down the court, and then looked as
// if it grew as it flew away)
test('in the chase view the ball keeps shrinking all the way to the far end', () => {
  const { CT } = phone(ms({ '2s': 16 }));
  for (const [name, H, f] of [['a narrow phone', 800, 469], ['a wide one', 915, 537], ['on its side', 360, 312]]) {
    const size = (d) => CT.ballSize({ H, view: 'chase', cam: { f } }, d).rad;
    for (let d = 5; d < 33; d++) assert.ok(size(d + 1) < size(d) * 0.99, `${name}: ${size(d)} px at ${d} m, ${size(d + 1)} px a metre on`);
    assert.ok(size(30) > 1.5, `${name}: only ${size(30)} px at the far baseline`);
  }
});
