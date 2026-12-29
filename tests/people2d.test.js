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

// How far (m) the middle of the strings is from the ball at each shot, and
// where a player is drawn after a lunge.
test('on a lunge the racket meets the ball, and one more step follows it', async () => {
  await load();
  const { OctopusRig, PhilosopherRig } = await import(js('rig3d.js'));
  const { Group, Vector3 } = await import(js('vec3.js'));
  const RACKET = 0.57, SCALE = 1.15, lunges = [], normal = [], steps = [];
  let struck = [];
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], ...CT.levelOpts('pro'), onEvent: (t, d) => { if (t === 'hit') struck.push({ ...d, at: { ...g.ball.pos } }); } });
  const men = g.players.map((p) => {
    const root = new Group(); root.scale.set(SCALE, SCALE, SCALE);
    return { root, rig: p.ch.id === 'octopus' ? new OctopusRig(root) : new PhilosopherRig(root), spd: 0, stride: 0 };
  });
  const sweet = new Vector3(), ball = new Vector3();
  for (let f = 0; f < 60 * 60 * 14 && (lunges.length < 6 || steps.length < 5) && g.phase !== 'matchOver'; f++) {
    struck = [];
    CT.updateGame(g, 1 / 60);
    for (const real of g.players) {
      const p = CT.shownPlayer(g, real), m = men[real.side], v = p.moving ? p.v : 0;
      m.root.position.set(p.x, 0, -p.y); m.root.rotation.y = (p.fwd || 1) > 0 ? Math.PI : 0;
      m.spd += (Math.min(1, v / p.ch.speed) - m.spd) * 0.15; m.stride += v / 60 * 2.3;
      m.rig.step({ t: p.anim, swing: p.swing, wing: p.swingWing, running: p.moving, toss: g.phase === 'toss' && g.server === p.side && p.swing < 0, speed: m.spd, lean: 0, stride: m.stride, jump: CT.jumpPhase(g, real) }, { g, p });
      // (as far out as the step after it goes, the way they lunged)
      const L = CT.lungePose(g, real);
      if (L && L.t > 0 && g.phase === 'rally') {
        if (m.id !== L.id) { m.id = L.id; m.far = 0; }
        m.far = Math.max(m.far, (p.x - real.x) * L.side);
        if (L.s === 1 && m.done !== L.id) { m.done = L.id; steps.push(m.far); }
      }
      const h = struck.find((x) => x.side === real.side);
      if (!h || h.kind === 'serve' || h.kind === 'overhead') continue;
      const M = m.rig.mo.out;
      if (m.rig.racket && m.rig.shaft) sweet.copy(m.rig.racket.position).addScaledVector(m.rig.shaft, 0.04 + RACKET);
      else sweet.copy(m.rig.arms[0].hand).addScaledVector(M.shaft, RACKET);
      m.root.worldToLocal(ball.set(h.at.x, h.at.z, -h.at.y));
      (real.lungeUntil >= g.time && real.lungeQ > 0 ? lunges : normal).push(sweet.distanceTo(ball) * SCALE);
    }
  }
  assert.ok(lunges.length >= 5 && steps.length >= 4, `${lunges.length} lunges, ${steps.length} steps`);
  assert.ok(Math.max(...lunges) < 0.3, `racket this far from the ball on a lunge: ${lunges.map((x) => x.toFixed(2))}`);
  assert.ok(normal.sort((a, b) => a - b)[Math.floor(normal.length * 0.9)] < 0.2, 'and on the rest');
  assert.ok(Math.min(...steps) > 0.7, `steps after a lunge: ${steps.map((x) => x.toFixed(2))}`);
});

test("the flat court doesn't load three.js", () => {
  for (const f of ['people2d', 'rig3d', 'strokes', 'vec3']) assert.doesNotMatch(fs.readFileSync(path.join(root, 'js', f + '.js'), 'utf8'), /from '(three|\.\.\/vendor)/);
});
