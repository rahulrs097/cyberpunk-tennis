// The drawn players (js/people2d.js): a match played through them, into a
// canvas that only checks what it's told to draw.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { loadEngine } = require('./engine.js');
const { fakeCanvas } = require('./canvas.js');

const CT = loadEngine(7);
const root = path.join(__dirname, '..');
const js = (f) => pathToFileURL(path.join(root, 'js', f)).href;

// a camera behind the near player, as render.js keeps it
function camera() {
  const up = -0.42, c = Math.cos(up), s = Math.sin(up);
  return { x: 0, y: -21, z: 8, F: { x: 0, y: c, z: s }, R: { x: 1, y: 0, z: 0 }, U: { x: 0, y: -s, z: c }, f: 640, cx: 206, cy: 300 };
}
async function load() {
  globalThis.CT = CT;
  globalThis.window = globalThis.window || globalThis;
  globalThis.window.CT = CT;
  CT.R2D = { SPRITE_SCALE: 1.15, LAMPS: [[-7.7, 16.5, '#ffb04a'], [7.7, 3, '#3fdcff'], [-7.7, -12, '#ffb04a']],
    inkBall: (ctx, x, y, rad) => ctx.arc(x, y, rad, 0, 7), BALL_LOOK: {} };   // (tests/scene2d.test.js)
  await import(js('people2d.js'));
}

test('the drawn players move and draw through a whole match', async () => {
  await load();
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], ...CT.levelOpts('pro'), onEvent() {} });
  const r = { cam: camera(), quality: 2 };
  const { ctx, seen } = fakeCanvas();
  let swings = 0;
  for (let f = 0; f < 60 * 60; f++) {
    CT.updateGame(g, 1 / 60);
    for (const p of g.players) {
      if (p.swing >= 0) swings++;
      const pose = { t: p.anim, swing: p.swing, wing: p.swingWing, running: p.moving, toss: g.phase === 'toss' && g.server === p.side && p.swing < 0, speed: 0, lean: 0, stride: p.anim * 9, jump: CT.jumpPhase(g, p) };
      r.quality = f % 3;
      CT.drawPlayer2d(ctx, r, g, p, pose);
    }
  }
  assert.ok(swings > 100, 'shots were played');
  assert.deepEqual(seen.bad.slice(0, 3), []);
  assert.ok(seen.calls > 1e5);
});

test("the menu's cards play their shots inside the card", async () => {
  await load();
  for (const id of ['octopus', 'philosopher']) {
    const { ctx, seen } = fakeCanvas();
    for (let f = 0; f < 30 * 7; f++) CT.drawPortrait(ctx, id, 170, 128, 5 + f / 30, true);
    assert.deepEqual(seen.bad.slice(0, 3), []);
    // (the racket's trail and a ball leaving may run off the sides)
    assert.ok(seen.y0 > -8 && seen.y1 < 134, `${id} draws from ${seen.y0} to ${seen.y1}`);
  }
});

test("the flat court doesn't load three.js", () => {
  for (const f of ['people2d', 'rig3d', 'strokes', 'vec3']) assert.doesNotMatch(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'), /from '(three|\.\.\/vendor)/);
});
