// The flat court's pen (js/pen.js): what it hands the graphics chip, checked
// as triangles, since there's no chip here.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const { loadEngine } = require('./engine.js');
const { fakeCanvas } = require('./canvas.js');

// a WebGL that takes everything, and keeps what was drawn
function fakeGl(seen, chip) {
  return new Proxy({}, { get(o, k) {
    if (k === 'getContextAttributes') return () => ({ stencil: true });
    if (k === 'getParameter') return (what) => (what === 'chip' ? chip : 4096);
    if (k === 'getExtension') return () => ({ UNMASKED_RENDERER_WEBGL: 'chip' });
    if (k === 'drawElements') return (kind, n) => { seen.draws++; seen.named += n; };
    if (k === 'texImage2D') return () => { seen.sent++; };
    if (/^[A-Z_0-9]+$/.test(String(k))) return k;
    return () => ({});
  } });
}
function court({ gl = true, search = '', chip = 'Adreno (TM) 722' } = {}) {
  let now = 1000;
  const seen = { draws: 0, named: 0, sent: 0 }, asked = [];
  const canvas = () => {
    const f = fakeCanvas(), on = {};
    f.ctx.measureText = () => ({ width: 100 }); f.ctx.getTransform = () => ({});
    return { width: 300, height: 150, style: {}, seen: f.seen, on, after() {}, addEventListener(k, fn) { on[k] = fn; },
      getContext: (kind, o) => { if (kind !== 'webgl2') return f.ctx; asked.push(o); return gl ? fakeGl(seen, chip) : null; } };
  };
  const CT = loadEngine(3, {
    document: { createElement: canvas, hidden: false, baseURI: 'http://x/', documentElement: { style: { setProperty() {} } } }, location: { search }, navigator: { hardwareConcurrency: 8, deviceMemory: 8 },
    devicePixelRatio: 2, performance: { now: () => now }, URL, Image: class {}, localStorage: { getItem: () => null, setItem() {} },
  }, ['pen.js', 'render.js', 'scene2d.js']);
  CT.drawPlayer2d = () => {};
  const cv = canvas(), r = CT.createRenderer(cv);
  r.auto = false;
  const look = (q, view) => { CT.setQuality(r, q); CT.setView(r, view); CT.resizeRenderer(r, 412, 780, 92, 24, 0); };
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], ...CT.levelOpts('pro'), onEvent() {} });
  const frame = (human = 0) => { for (let i = 0; i < 6; i++) CT.updateGame(g, 1 / 60); now += 100; CT.renderGame(r, g, human, null, null); };
  return { CT, r, cv, g, seen, asked, look, frame };
}
const pen = () => { const P = court().CT.createPen(); P.canvas.width = 400; P.canvas.height = 400; P.begin(); return P; };

// every corner is a number, and every triangle names corners that are there
function sound(P) {
  for (let i = 0; i < P.n * 5; i++) if (i % 5 !== 2 && !Number.isFinite(P.F[i])) return `corner ${(i / 5) | 0} is ${P.F[i]}`;
  for (let i = 0; i < P.m; i++) if (P.T[i] >= P.n) return `triangle ${(i / 3) | 0} names corner ${P.T[i]} of ${P.n}`;
  return '';
}
// how much is painted, in pixels: each triangle's size by how solid it is,
// looked at in 144 places
function painted(P) {
  const N = 12;
  let sum = 0;
  for (let i = 0; i < P.m; i += 3) {
    const [a, b, c] = [P.T[i], P.T[i + 1], P.T[i + 2]].map((k) => [P.F[k * 5], P.F[k * 5 + 1], (P.I[k * 5 + 2] >>> 24) / 255, P.F[k * 5 + 3], P.F[k * 5 + 4]]);
    let solid = 0;
    for (let u = 0; u < N; u++) for (let v = 0; v < N; v++) {
      let s = (u + 0.5) / N, t = (v + 0.5) / N;
      if (s + t > 1) { s = 1 - s; t = 1 - t; }
      const [, , al, q, w] = a.map((_, k) => a[k] * (1 - s - t) + b[k] * s + c[k] * t);
      solid += al * Math.max(0, Math.min(1, w - Math.abs(q)));
    }
    sum += (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2) * (solid / N / N);
  }
  return sum;
}
const near = (got, want, by, what) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got.toFixed(2)}, not ${want.toFixed(2)}`);

test('a shape covers what it should, whichever way round it is drawn', () => {
  const shapes = {
    square: [(P) => { P.moveTo(10, 10); P.lineTo(50, 10); P.lineTo(50, 50); P.lineTo(10, 50); }, 1600],
    'square, backwards': [(P) => { P.moveTo(10, 10); P.lineTo(10, 50); P.lineTo(50, 50); P.lineTo(50, 10); P.closePath(); }, 1600],
    'a line thinner than a pixel': [(P) => { P.moveTo(10, 10); P.lineTo(210, 10); P.lineTo(210, 10.2); P.lineTo(10, 10.2); }, 40],
    'one that narrows with distance': [(P) => { P.moveTo(10, 100); P.lineTo(18, 100); P.lineTo(14.2, 300); P.lineTo(13.8, 300); }, 840],
    circle: [(P) => P.arc(100, 100, 20, 0, Math.PI * 2), Math.PI * 400],
    'circle, backwards': [(P) => { P.moveTo(120, 100); P.arc(100, 100, 20, 0, Math.PI * 2, true); }, Math.PI * 400],
    'half a circle': [(P) => P.arc(100, 100, 20, Math.PI, 0), Math.PI * 200],
    'the other half': [(P) => P.arc(100, 100, 20, Math.PI, 0, true), Math.PI * 200],
  };
  for (const [name, [trace, size]] of Object.entries(shapes)) {
    const P = pen();
    P.fillStyle = '#fff'; P.beginPath(); trace(P); P.fill();
    assert.equal(sound(P), '', name);
    near(painted(P), size, size * 0.03 + 0.5, name);
    // ... turned, and twice the size
    P.begin(); P.fillStyle = '#ffffff'; P.translate(200, 60); P.rotate(0.6); P.scale(2, 2); P.beginPath(); trace(P); P.fill();
    if (!/narrows|line/.test(name)) near(painted(P), size * 4, size * 0.1, name + ', turned and scaled');
  }
});

test('a line is as wide as asked, and a very thin one is fainter instead', () => {
  for (const [w, col, k] of [[6, '#ffffff', 1], [2, '#ffffff', 1], [0.4, '#ffffff', 1], [1, 'rgba(255,255,255,0.5)', 0.5]]) {
    const P = pen();
    P.strokeStyle = col; P.lineWidth = w; P.beginPath(); P.moveTo(20, 20); P.lineTo(120, 20); P.lineTo(220, 60); P.stroke();
    assert.equal(sound(P), '');
    const size = (100 + Math.hypot(100, 40)) * w * k;
    near(painted(P), size, size * 0.06, `width ${w}`);
  }
});

test('a shape that bends inwards, or crosses itself while see-through, is marked out first', () => {
  const P = pen(), kinds = () => Array.from(P.list).filter((_, i) => i % 4 === 0);
  P.fillStyle = '#ff0000'; P.beginPath(); for (const [x, y] of [[10, 10], [60, 10], [60, 60], [35, 25], [10, 60]]) P.lineTo(x, y); P.fill();
  assert.deepEqual(kinds(), [2, 4]);
  P.begin(); P.strokeStyle = 'rgba(255,0,0,0.4)'; P.lineWidth = 8; P.beginPath(); P.moveTo(10, 10); P.lineTo(90, 90); P.lineTo(90, 10); P.lineTo(10, 90); P.stroke();
  assert.deepEqual(kinds(), [3, 4]);
  // plain ones go out together, whatever their colours
  P.begin(); for (const col of ['#ff0000', '#00ff00', '#0000ff']) { P.fillStyle = col; P.fillRect(10, 10, 20, 20); }
  assert.deepEqual(kinds(), [0]);
});

test('a match on the flat court goes out in a few batches, in every view and level', () => {
  const c = court();
  for (const view of ['chase', 'first']) for (const q of [0, 1, 2]) for (const human of [0, 1]) {
    c.look(q, view);
    for (let f = 0; f < 60; f++) {
      const { seen } = c, was = seen.draws;
      c.frame(human);
      assert.equal(sound(c.r.pen), '');
      assert.equal(seen.draws - was, c.r.pen.list.length / 4);
      assert.ok(seen.draws - was < 200, `${seen.draws - was} batches in a frame`);
    }
  }
  assert.equal(c.r.shown, 'pen');
  assert.equal(c.r.canvas.style.opacity, '0');
  // a picture is sent when it's new, not every frame
  const sent = c.seen.sent;
  for (let f = 0; f < 60; f++) c.frame();
  assert.ok(c.seen.sent - sent < 8, `${c.seen.sent - sent} pictures sent in 60 frames`);
});

test('the players draw with it too', async () => {
  const { CT, r, g, look, frame } = court();
  look(2, 'chase'); frame();
  globalThis.CT = CT; globalThis.window = globalThis.window || globalThis; globalThis.window.CT = CT;
  await import(pathToFileURL(path.join(__dirname, '..', 'js', 'people2d.js')).href);
  for (let f = 0; f < 200; f++) {
    look(f % 3, f % 40 < 20 ? 'chase' : 'first'); frame(f % 2);
    assert.equal(sound(r.pen), '');
    assert.ok(r.pen.list.length / 4 < 340, `${r.pen.list.length / 4} batches in a frame`);
  }
  assert.equal(r.pen.stack.length, 0);
});

test("a phone that can't gets the 2D canvas, and so does one whose graphics chip gives up", () => {
  for (const o of [{ gl: false }, { search: '?canvas' }, { chip: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)' }]) {
    const c = court(o);
    c.look(1, 'chase'); c.frame();
    assert.equal(c.r.pen, null);
    assert.equal(c.r.shown, '');
    assert.ok(c.cv.seen.calls > 1000);
  }
  // (software drawing is turned down, unless it's asked for)
  for (const [search, no] of [['', true], ['?pen', false]]) { const c = court({ search }); c.look(1, 'chase'); c.frame(); assert.equal(c.asked[0].failIfMajorPerformanceCaveat, no); }
  const c = court();
  c.look(1, 'chase'); c.frame();
  const before = c.cv.seen.calls;
  c.r.pen.canvas.on.webglcontextlost({ preventDefault() {} }); c.frame();
  assert.equal(c.r.shown, ''); assert.equal(c.r.canvas.style.opacity, '');
  assert.ok(c.cv.seen.calls > before + 1000);
  const sent = c.seen.sent;
  c.r.pen.canvas.on.webglcontextrestored(); c.frame();
  assert.equal(c.r.shown, 'pen');
  assert.ok(c.seen.sent > sent, 'its pictures are sent again');
});
