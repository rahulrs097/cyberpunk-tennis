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

test('the further a row of buildings is, the less it slides as you run', () => {
  const { CT, r, look, play } = flatCourt();
  look(2, 'chase'); play(0.2, 0);
  const at = (x) => {
    const seen = new Map(), { ctx } = fakeCanvas();
    ctx.drawImage = (cv, left) => { if (!seen.has(cv)) seen.set(cv, left); };
    r.cam.x = x; CT.scene2d.drawSky(ctx, r);
    return [r.sky, r.midRow.cv, r.nearRow.cv].map((cv) => seen.get(cv));
  };
  const a = at(-2), [far, mid, near] = at(2).map((x, i) => Math.abs(x - a[i]));
  assert.equal(far, 0);
  assert.ok(mid > 1 && near > mid * 1.5 && near < mid * 3, `${mid} and ${near} px`);
  // (4 m to the side: a small part of a near roof's width)
  assert.ok(near < r.W * 0.04, `${near} px`);
  // at the lowest level it's all one strip
  look(0, 'chase');
  assert.deepEqual(at(2).slice(1), [undefined, undefined]);
});

for (const [W, H] of [[412, 780], [915, 412], [360, 640], [1280, 800], [800, 1000]]) test(`one moon, and no seam in the sky, all the way round at ${W}x${H}`, () => {
  const { CT, r, look, play } = flatCourt(W, H);
  for (const q of [0, 1, 2]) for (const human of [0, 1]) {
    look(q, 'first'); play(0.1, human);
    const c = r.cam, where = new Set(), ahead = human * Math.PI;
    const at = (yaw) => {
      const seen = { sky: [], moon: [] }, { ctx } = fakeCanvas();
      ctx.drawImage = (cv, x, y, w) => { if (cv === r.sky) seen.sky.push(x); if (cv === r.moon.cv && x < W && x + w > 0) seen.moon.push(x); };
      c.yaw = yaw; CT.scene2d.drawSky(ctx, r);
      return seen;
    };
    let views = 0;
    for (let i = -180; i <= 180; i++) {
      const yaw = (i * Math.PI) / 180, { sky, moon } = at(yaw);
      assert.ok(sky[0] <= 0 && sky.at(-1) + r.skyW >= W, 'the sky fills the screen');
      assert.ok(moon.length <= 1, `${moon.length} moons at once`);
      for (const x of moon) {
        views++;
        const way = yaw - ahead + (x + r.moon.w / 2 - c.cx) / c.f;
        where.add(Math.round(Math.atan2(Math.sin(way), Math.cos(way)) * 1000));
        // (it's hung on the bit of sky it was painted with)
        const off = (x - sky[0] - r.moon.x) / r.skyW;
        assert.ok(Math.abs(off - Math.round(off)) < 1e-6, `${off}`);
      }
    }
    assert.ok(views > 20 && Math.max(...where) - Math.min(...where) <= 1, `seen in directions ${[...where]}`);
    // in front of you, whichever end you play from
    assert.equal(at(ahead).moon.length, 1);
    // no jump where the angle goes from 180 to -180 degrees
    const a = at(Math.PI - 1e-9).sky[0], b = at(-Math.PI + 1e-9).sky[0], d = (a - b) / r.skyW;
    assert.ok(Math.abs(d - Math.round(d)) < 1e-5, `the sky jumps ${d}`);
  }
});

test('the ball is drawn at any size, spin and speed, in both looks', () => {
  const { CT } = flatCourt(), { inkBall, BALL_LOOK } = CT.R2D, calls = {};
  for (const neon of [true, false]) {
    const { ctx, seen } = fakeCanvas();
    for (const rad of [0.4, 2, 6, 40]) for (let i = 0; i < 24; i++) {
      const t = i * 0.7;
      inkBall(ctx, 100, 100, rad, { ...BALL_LOOK, neon, long: (i % 4) * 0.08, flat: (i % 3) * 0.15, dir: t, roll: t, ax: Math.cos(t), ay: Math.sin(t) * 0.6, az: Math.sin(t) * 0.8 });
    }
    assert.deepEqual(seen.bad.slice(0, 5), []);
    // (its seam stays on the ball)
    assert.ok(Math.max(-seen.x0, seen.x1, -seen.y0, seen.y1) <= 40, JSON.stringify(seen));
    calls[neon] = seen.calls;
  }
  assert.ok(calls[true] > calls[false], 'only the Cyberpunk ball has a halo');
});

for (const look of ['real', 'red']) test(`the ball draws in a match with the ${look} look too, and its seam rolls`, () => {
  const c = flatCourt();
  c.CT.setBall(c.r, look);
  c.look(2, 'chase'); c.play(8, 0);
  const roll = c.r.roll;
  c.play(3, 0);
  assert.notEqual(c.r.roll, roll);
  assert.equal(c.CT.R2D.BALL_LOOK.neon, false);
  assert.equal(c.CT.R2D.BALL_LOOK.red, look === 'red');
  assert.deepEqual(c.made.flatMap((s) => s.bad).slice(0, 5), []);
});

test('the billboard draws everything it can say, drawn or as an LED sign', () => {
  const { CT, r, made, look } = flatCourt();
  look(2, 'chase');
  for (const led of [false, true]) {
    r.want3d = led;
    const show = () => { const { src, on } = CT.R2D.boardSource(r); assert.ok(src && on > 0); };
    CT.showOpponent(r, { name: 'A name of sixteen' }); show(); CT.showOpponent(r, null); show();
    for (const word of ['OMG!!', 'PAINTING THE LINES', '']) { CT.showBillboard(r, word, '#ff3fb4', 3); show(); }
    for (const m of [0.03, -0.004]) { CT.showLineCall(r, { m, x: 4.1, y: 6, vx: 4, vy: 22, box: null }, 3); r.board.from -= 1; show(); }
    for (const id of CT.BOARD_ANIMS) for (const age of [0.2, 0.9, 1.5, 2.6]) { CT.showBillboard(r, 'X', '#25d9ff', 9, id, { kmh: 214 }); r.board.from -= age; show(); }
    r.board = null;
    for (const server of [0, 1]) { CT.showScore(r, { text: '30-15', label: '2-1', server }); show(); CT.showPing(r, { ms: 90, slow: true }); show(); CT.showPing(r, null); }
    CT.showScore(r, null); CT.showPing(r, { ms: 900, held: true }); show(); CT.showPing(r, null);
  }
  assert.deepEqual(made.flatMap((s) => s.bad).slice(0, 5), []);
});
