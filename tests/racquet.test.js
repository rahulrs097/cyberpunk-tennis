// The phone racquet (js/racquet.js) and the swing-to-shot step every real
// swing shares (js/swing.js). Run with `npm test`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadEngine } = require('./engine');

const near = (a, b, e = 1e-9) => Math.abs(a - b) < e;

test('racquet: the orientation matrix takes the phone axes to the world', () => {
  const { Racquet } = loadEngine();
  // flat, top to the north: the phone's axes are the world's
  const I = Racquet.orientMatrix(0, 0, 0);
  assert.deepEqual([...I].map((v) => Math.round(v) + 0), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  // held upright facing you: its top points up, its screen to the south
  const R = Racquet.orientMatrix(0, 90, 0);
  assert.ok(near(R[7], 1) && near(R[5], -1));
  // flat, turned 90 degrees to the left: the top points west
  const L = Racquet.orientMatrix(90, 0, 0);
  assert.ok(near(L[1], -1) && near(L[4], 0));
});

test('racquet: the head moves as spin x long axis, and a twist of the wrist does nothing', () => {
  const { Racquet } = loadEngine();
  // turning about the phone's z (screen normal) at 573 deg/s: the head moves sideways at 10/s
  const v = Racquet.headVelocity({ alpha: 573, beta: 0, gamma: 0 });
  assert.ok(near(v[0], -10, 0.01) && near(v[1], 0) && near(v[2], 0));
  // about its x: the head goes up or down
  assert.ok(near(Racquet.headVelocity({ alpha: 0, beta: 573, gamma: 0 })[2], 10, 0.01));
  // about its own long axis: nothing
  assert.deepEqual([...Racquet.headVelocity({ alpha: 0, beta: 0, gamma: 900 })].map((v) => Math.abs(v)), [0, 0, 0]);
});

// samples of a swing peaking at `peak` (head velocity per unit speed `dir`) at 60 Hz
function swing(det, t0, peak, dir, ms = 300) {
  const out = [];
  for (let t = 0; t <= ms; t += 1000 / 60) {
    const f = Math.sin(Math.PI * t / ms);
    const sw = det.feed(t0 + t / 1000, dir.map((d) => d * peak * f * f));
    if (sw) out.push(sw);
  }
  for (let t = 0; t < 200; t += 1000 / 60) { const sw = det.feed(t0 + (ms + t) / 1000, [0, 0, 0]); if (sw) out.push(sw); }
  return out;
}

test('racquet: a swing is found once, at its fastest moment', () => {
  const { Racquet } = loadEngine();
  const det = Racquet.createDetector();
  const got = swing(det, 10, 12, [0, 1, 0]);
  assert.equal(got.length, 1);
  assert.ok(Math.abs(got[0].t - 10.15) < 0.02, 'struck at the peak: ' + got[0].t);
  assert.ok(near(got[0].speed, 12, 0.2));
  // moving the phone about gently is not a swing
  assert.equal(swing(Racquet.createDetector(), 20, 5, [0, 1, 0]).length, 0);
});

test('racquet: once aimed, a takeback (the head going backwards) is not a swing, but a smash coming down is', () => {
  const { Racquet } = loadEngine();
  const det = Racquet.createDetector();
  det.fwd = [0, 1];
  assert.equal(swing(det, 10, 10, [0, -1, 0]).length, 0);
  assert.equal(swing(det, 11, 12, [0, 1, 0]).length, 1);
  assert.equal(swing(det, 12, 14, [0, -0.3, -0.95]).length, 1);
});

test('racquet: forward is where the top points, or the back faces when it points up', () => {
  const { Racquet } = loadEngine();
  const f = Racquet.forwardOf(Racquet.orientMatrix(0, 10, 0));
  assert.ok(near(f[0], 0, 1e-6) && near(f[1], 1, 1e-6));
  // upright, screen to the south: its back faces north
  const g = Racquet.forwardOf(Racquet.orientMatrix(0, 90, 0));
  assert.ok(near(g[1], 1, 1e-6));
});

test('racquet: faster is more pace, up is topspin, down is slice, across is the aim', () => {
  const { Racquet } = loadEngine();
  const fwd = [0, 1];
  const shot = (speed, v) => Racquet.shotOf({ speed, v: v.map((d) => d * speed) }, fwd);
  const slow = shot(7, [0, 1, 0]), fast = shot(14, [0, 1, 0]);
  assert.ok(slow.pace < 0.2 && fast.pace > 0.8 && fast.over === 0);
  assert.ok(shot(30, [0, 1, 0]).over > 0.5, 'swung far too hard flies long');
  assert.equal(shot(12, [0, 0.9, 0.44]).spinDir, 1);
  const sl = shot(12, [0.3, 0.75, -0.6]);
  assert.equal(sl.spinDir, -1);
  // a slice's aim is mirrored as a swipe's is; the smash/serve aim is not
  assert.ok(sl.aim < 0 && sl.smash.aim > 0);
  const right = shot(12, [0.4, 0.9, 0.1]), left = shot(12, [-0.4, 0.9, 0.1]);
  assert.ok(right.aim > 0.3 && near(left.aim, -right.aim));
  assert.ok(shot(8, [0, 0.5, 0.86]).lob, 'slow and steeply up is a lob');
  // not aimed yet: everything goes straight
  assert.equal(Racquet.shotOf({ speed: 12, v: [6, 6, 0] }, null).aim, 0);
});

test('swing: toInput makes a shot the host would accept from a guest', () => {
  const CT = loadEngine();
  const input = CT.Swing.toInput({ pace: 0.7, spin: 0.2, aim: 0.3 });
  const wire = (v) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(wire(CT.Input.cleanInput(wire(input))), wire(input));
  assert.equal(CT.Swing.toInput({ pace: 2, spin: -5, aim: 9 }).pace, 1);
});

test('swing: a racquet swing plays in a real practice rally', () => {
  const CT = loadEngine();
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'feeder'], autoMove: [true, false], timeScale: 0.75,
    drill: { wing: 'fh', feed: 'drive', reps: 0, vary: false } });
  let hits = 0, swung = false;
  for (let f = 0; f < 60 * 20; f++) {
    CT.updateGame(g, 1 / 60);
    if (g.ball.lastHitter === 0) { if (!swung) hits++; swung = true; } else swung = false;
    const tm = CT.swipeTiming(g, 0);
    // swing as the ball arrives, the shot landing 60 ms later (lag), timed from the fastest moment
    if (tm && !tm.whiff && near(tm.err, 0.06, 0.009)) {
      const shot = CT.Racquet.shotOf({ speed: 12, v: [0, 12, 2] }, [0, 1]);
      CT.requestSwipe(g, 0, shot, tm.err - 0.06 * g.timeScale);
    }
  }
  assert.ok(hits >= 3, 'hit ' + hits + ' feeds');
});
