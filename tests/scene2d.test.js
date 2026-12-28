// The Cyberpunk court's scenery (js/scene2d.js), through render.js: a match
// drawn from both ends, in both views and at every graphics level, into a
// canvas that only checks what it's told to draw.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadEngine } = require('./engine.js');
const { fakeCanvas } = require('./canvas.js');

function flatCourt(W = 412, H = 780) {
  let now = 1000;
  const made = [];
  const canvas = () => { const f = fakeCanvas(); made.push(f.seen); f.ctx.measureText = () => ({ width: 100 }); f.ctx.getTransform = () => ({}); return { getContext: () => f.ctx, seen: f.seen, addEventListener() {}, style: {} }; };
  const CT = loadEngine(3, {
    document: { createElement: canvas, hidden: false, baseURI: 'http://x/', documentElement: { style: { setProperty() {} } } }, location: { search: '' }, navigator: { hardwareConcurrency: 8, deviceMemory: 8 },
    devicePixelRatio: 2, performance: { now: () => now }, URL, Image: class {}, localStorage: { getItem: () => null, setItem() {} },
  }, ['render.js', 'scene2d.js']);
  CT.drawPlayer2d = () => {};   // (tests/people2d.test.js)
  const cv = canvas(), r = CT.createRenderer(cv);
  const look = (q, view) => { CT.setQuality(r, q); CT.setView(r, view); CT.resizeRenderer(r, W, H, 92, 24, 0); };
  const play = (secs, human) => {
    const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], ...CT.levelOpts('pro'), onEvent() {} });
    for (let f = 0; f < secs * 60; f++) { CT.updateGame(g, 1 / 60); now += 1000 / 60; if (f % 4 === 0) CT.renderGame(r, g, human, null, null); }
  };
  return { CT, r, cv, made, look, play };
}

for (const [W, H] of [[412, 780], [915, 412]]) test(`the scenery draws in every view and level at ${W}x${H}`, () => {
  const c = flatCourt(W, H), calls = [];
  for (const human of [0, 1]) for (const view of ['chase', 'first']) for (const q of [0, 1, 2]) {
    c.look(q, view);
    const before = c.cv.seen.calls;
    c.play(12, human);
    calls.push([q, c.cv.seen.calls - before]);
  }
  assert.deepEqual(c.made.flatMap((s) => s.bad).slice(0, 5), []);
  // the lower the graphics level, the less there is to draw
  for (let i = 0; i < calls.length; i += 3) assert.ok(calls[i][1] < calls[i + 1][1] && calls[i + 1][1] < calls[i + 2][1], JSON.stringify(calls));
});

test('the scenery draws wherever the camera looks', () => {
  const { CT, r, made, look } = flatCourt();
  look(2, 'first');
  const { ctx, seen } = fakeCanvas(), S = CT.scene2d, c = r.cam;
  for (let i = 0; i < 400; i++) {
    const yaw = i * 0.7, pitch = Math.sin(i * 0.37) * 0.9, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    Object.assign(c, { x: Math.sin(i * 1.3) * 14, y: Math.cos(i * 0.9) * 20, z: 0.4 + (i % 9), yaw, pitch,
      F: { x: sy * cp, y: cy * cp, z: sp }, R: { x: cy, y: -sy, z: 0 }, U: { x: -sy * sp, y: -cy * sp, z: cp } });
    r.view = i % 2 ? 'first' : 'chase'; r.quality = i % 3;
    S.drawSky(ctx, r); S.drawLot(ctx, r); S.drawCourt(ctx, r); S.drawNet(ctx, r);
    for (const q of CT.R2D.CARS) S.drawCar(ctx, r, q);
    for (const l of CT.R2D.LAMPS) S.drawLamp(ctx, r, l);
    for (const t of S.THINGS) S.drawProp(ctx, r, t);
  }
  assert.deepEqual([...seen.bad, ...made.flatMap((s) => s.bad)].slice(0, 5), []);
});
