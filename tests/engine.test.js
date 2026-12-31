// Run with `npm test` (Node 20+, no dependencies).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadEngine, levelOpts, makeBot, playSet, loadNet } = require('./engine');

// the engine runs in its own sandbox, so copy its objects out before deepEqual
const plain = (v) => JSON.parse(JSON.stringify(v));

// ---------------- scoring ----------------
function win(CT, m, side, n) { let r; for (let i = 0; i < n; i++) r = CT.awardPoint(m, side); return r; }

test('a game goes 15, 30, 40, game', () => {
  const CT = loadEngine();
  const m = CT.createMatch(0);
  const labels = [];
  for (let i = 0; i < 3; i++) { CT.awardPoint(m, 0); labels.push(CT.pointLabel(m, 0)); }
  assert.deepEqual(plain(labels), ['15', '30', '40']);
  assert.equal(CT.awardPoint(m, 0), 'game');
  assert.deepEqual(plain(m.games), [1, 0]);
  assert.equal(m.server, 1, 'serve passes to the other player');
});

test('deuce and advantage', () => {
  const CT = loadEngine();
  const m = CT.createMatch(0);
  win(CT, m, 0, 3); win(CT, m, 1, 3);
  assert.equal(CT.matchCallout(m), 'Deuce');
  CT.awardPoint(m, 1);
  assert.equal(CT.pointLabel(m, 1), 'AD');
  CT.awardPoint(m, 0);
  assert.equal(CT.matchCallout(m), 'Deuce');
  CT.awardPoint(m, 0);
  assert.equal(CT.awardPoint(m, 0), 'game');
  assert.deepEqual(plain(m.games), [1, 0]);
});

test('a set needs six games and a two-game lead', () => {
  const CT = loadEngine();
  const m = CT.createMatch(0);
  for (let i = 0; i < 5; i++) { win(CT, m, 0, 4); win(CT, m, 1, 4); }
  assert.deepEqual(plain(m.games), [5, 5]);
  win(CT, m, 0, 4);
  assert.equal(m.over, false, '6-5 is not a set');
  assert.equal(win(CT, m, 0, 4), 'match', 'one set is the match');
  assert.equal(m.winner, 0);
});

test('a tiebreak match is one first-to-7, win-by-2 tiebreak, served in twos', () => {
  const CT = loadEngine();
  const m = CT.createMatch(1, 'tb');
  assert.equal(m.tiebreak, true);
  assert.equal(CT.matchCallout(m), 'Tiebreak');
  const servers = [];
  for (let i = 0; i < 6; i++) { servers.push(CT.currentServer(m)); CT.awardPoint(m, i % 2); }
  assert.deepEqual(servers, [1, 0, 0, 1, 1, 0]);
  assert.deepEqual(plain(m.points), [3, 3]);
  win(CT, m, 0, 3);
  assert.equal(m.over, false, '6-3 is not over');
  assert.equal(CT.wouldWinMatch(m, 0), true);
  assert.equal(CT.awardPoint(m, 0), 'match');
  assert.equal(m.winner, 0);
  assert.equal(CT.matchScoreText(m, 0), '7–3');
  assert.equal(CT.matchScoreText(m, 1), '3–7');
});

test('best of 3: a set won goes on to the next set at 0-0; two sets win the match', () => {
  const CT = loadEngine();
  const m = CT.createMatch(0, 'bo3');
  const games = (side, n) => { let r; for (let i = 0; i < n; i++) r = win(CT, m, side, 4); return r; };
  assert.equal(games(0, 6), 'set');
  assert.equal(m.over, false);
  assert.deepEqual(plain(m.sets), [1, 0]);
  assert.deepEqual(plain(m.games), [0, 0]);
  assert.equal(CT.wouldWinMatch(m, 0), false, 'one set up is not a match point at 0-0');
  // the second set to a tiebreak, which side 1 wins
  for (let i = 0; i < 6; i++) { games(0, 1); games(1, 1); }
  assert.equal(m.tiebreak, true);
  const tbFirst = m.tbFirstServer;
  assert.equal(win(CT, m, 1, 7), 'set');
  assert.equal(m.tiebreak, false);
  assert.equal(CT.currentServer(m), 1 - tbFirst, 'whoever received first in the tiebreak serves the next set');
  assert.deepEqual(plain(m.sets), [1, 1]);
  assert.equal(CT.matchScoreText(m, 0), '6–0 6–7 (0–7) 0–0');
  games(0, 5);
  assert.equal(CT.wouldWinMatch(m, 0), false);
  win(CT, m, 0, 3);
  assert.equal(CT.wouldWinMatch(m, 0), true, 'match point at 5-0 40-0 in the third');
  assert.equal(CT.awardPoint(m, 0), 'match');
  assert.equal(m.winner, 0);
  assert.equal(CT.matchScoreText(m, 0), '6–0 6–7 (0–7) 6–0');
  assert.deepEqual(plain(CT.setScores(m, 1)), [[0, 6], [7, 6, 7, 0], [0, 6]]);
});

test('a match with no format (a save from before formats) is one set', () => {
  const CT = loadEngine();
  const m = CT.createMatch(0);
  delete m.format; delete m.sets; delete m.setLog;
  for (let i = 0; i < 5; i++) win(CT, m, 0, 4);
  assert.equal(win(CT, m, 0, 4), 'match');
  assert.equal(CT.matchScoreText(m, 0), '6–0');
});

test('CPU matches play out in every format, and the tracker sees the end', () => {
  for (const format of ['tb', 'set', 'bo3']) {
    const CT = loadEngine(4);
    let over = null, sets = 0;
    const t = CT.createAchievementTracker(0, 'club', null, 'octopus');
    const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], format, ...levelOpts(CT, 'club'), onEvent: (ty, d) => {
      if (ty !== 'point') return;
      if (d.result === 'set') sets++;
      const r = t.point(d);
      if (r.over) over = r.over;
    } });
    for (let i = 0; i < 60 * 3600 * 3 && g.phase !== 'matchOver'; i++) CT.updateGame(g, 1 / 60);
    assert.equal(g.phase, 'matchOver', format + ' finished');
    assert.ok(over, format + ': the tracker saw the end');
    assert.equal(over.format, format);
    assert.equal(over.sets.length, format === 'bo3' ? 2 + (sets === 2 ? 1 : 0) : 1);
    if (format === 'bo3') assert.ok(sets === 1 || sets === 2, 'a set won before the last');
  }
});

test('tiebreak matches do not hand out game achievements', () => {
  const CT = loadEngine();
  const t = CT.createAchievementTracker(0, 'pro', null, 'octopus');
  const m = CT.createMatch(0, 'tb');
  let res;
  for (let i = 0; i < 7; i++) {
    const tiebreak = m.tiebreak;
    const result = CT.awardPoint(m, 0);
    res = t.point({ winner: 0, text: 'Winner', server: 0, shots: 3, tiebreak, result, games: m.games.slice(), points: m.points.slice(),
      matchPoint: [false, false], format: 'tb', setLog: m.setLog.map((x) => x.slice()) });
  }
  assert.ok(res.over && res.over.won);
  for (const id of ['matchTb', 'proChampionTb', 'clinicalTb', 'machineTb', 'goldenTb']) assert.ok(res.earned.includes(id), id);
  for (const id of ['game', 'loveGame', 'tiebreak', 'noLove', 'clinical', 'bagel', 'match', 'proChampion', 'machine', 'goldenSet', 'goldenMatch']) assert.ok(!res.earned.includes(id), id);
});

// Plays a best-of-3 match game by game: `games` lists each game's winner
// (every game won to love, with winners). Returns every id earned and the end.
function playBo3(games, mode = 'pro') {
  const CT = loadEngine();
  const t = CT.createAchievementTracker(0, mode);
  const m = CT.createMatch(0, 'bo3');
  const earned = [];
  let res;
  for (const g of games) {
    for (let i = 0; i < 4 && !m.over; i++) {
      const server = CT.currentServer(m), tiebreak = m.tiebreak;
      const result = CT.awardPoint(m, g);
      res = t.point({ winner: g, text: 'Winner', server, shots: 3, tiebreak, result, games: m.games.slice(), points: m.points.slice(),
        matchPoint: [false, false], format: 'bo3', setLog: m.setLog.map((x) => x.slice()) });
      earned.push(...res.earned);
    }
  }
  return { earned, over: res.over };
}
const games = (...runs) => runs.flatMap(([w, n]) => Array(n).fill(w));

test('best of 3: its own versions of the match achievements', () => {
  // 6-0 6-0: bagel (twice), no bakery, the best-of-3 versions only (48
  // winners: two short of a best-of-3 Demolition)
  let r = playBo3(games([0, 12]));
  assert.ok(r.over.won);
  for (const id of ['matchBo3', 'proChampionBo3', 'clinicalBo3', 'machineBo3', 'noLoveBo3', 'goldenMatch']) assert.ok(r.earned.includes(id), id);
  for (const id of ['match', 'proChampion', 'demolition', 'bakery', 'breadstick', 'comeback', 'comebackBo3', 'demolitionBo3', 'goldenTb']) assert.ok(!r.earned.includes(id), id);
  // each set is a one-set Clinical, Machine and No Love of its own
  for (const id of ['clinical', 'machine', 'noLove']) assert.equal(r.earned.filter((x) => x === id).length, 2, id);
  assert.equal(r.earned.filter((id) => id === 'bagel').length, 2);
  // a golden set for each set
  assert.equal(r.earned.filter((id) => id === 'goldenSet').length, 2);
  // a golden first set, then a point dropped: one golden set, no golden match
  r = playBo3(games([0, 6], [1, 1], [0, 6]));
  assert.equal(r.earned.filter((id) => id === 'goldenSet').length, 1);
  assert.ok(!r.earned.includes('goldenMatch'));
  // 6-0 then 6-1: the bakery
  r = playBo3(games([0, 6], [1, 1], [0, 6]));
  assert.ok(r.earned.includes('bagel') && r.earned.includes('breadstick') && r.earned.includes('bakery'));
  assert.ok(!r.earned.includes('noLoveBo3'), 'a game lost to love');
  // lose the first set, then win: comeback; one bagel set is enough for a bagel
  r = playBo3(games([1, 6], [0, 6], [0, 5], [1, 1], [0, 1]));
  assert.ok(r.over.won && r.earned.includes('comebackBo3') && r.earned.includes('bagel') && r.earned.includes('breadstick'));
  assert.ok(r.earned.includes('bakery') && !r.earned.includes('comeback'));
  // a 6-0 set in a match that's lost still bakes a bagel
  r = playBo3(games([0, 6], [1, 12]));
  assert.ok(!r.over.won && r.earned.includes('bagel') && !r.earned.includes('matchBo3'));
  // not on Club
  r = playBo3(games([0, 12]), 'club');
  assert.ok(r.earned.includes('matchBo3') && !r.earned.includes('bagel') && !r.earned.includes('proChampionBo3'));
});

// Plays points through real scoring in `format`, feeding side 0's tracker.
// pts: who wins each (0/1, by a winner) or { w, text }. Returns every id
// earned and the match.
function playPts(format, pts, mode = 'pro') {
  const CT = loadEngine();
  const t = CT.createAchievementTracker(0, mode);
  const m = CT.createMatch(0, format);
  const earned = [];
  for (const p of pts) {
    if (m.over) break;
    const w = typeof p === 'object' ? p.w : p, text = typeof p === 'object' ? p.text : 'Winner';
    const server = CT.currentServer(m), tiebreak = m.tiebreak;
    const result = CT.awardPoint(m, w);
    earned.push(...t.point({ winner: w, text, server, shots: 3, tiebreak, result, games: m.games.slice(), points: m.points.slice(),
      matchPoint: [false, false], format, setLog: m.setLog.map((x) => x.slice()) }).earned);
  }
  return { earned, m };
}
// trade love games to 6-6
const toSixAll = () => { const a = []; for (let i = 0; i < 6; i++) a.push(0, 0, 0, 0, 1, 1, 1, 1); return a; };
const count = (r, id) => r.earned.filter((x) => x === id).length;

test('a tiebreak inside a set earns the tiebreak versions, judged on that tiebreak alone', () => {
  // one set, tiebreak won 7-0 with winners: golden, clinical, machine
  let r = playPts('set', [...toSixAll(), ...Array(7).fill(0)]);
  for (const id of ['goldenTb', 'clinicalTb', 'machineTb', 'demolitionTb', 'tiebreak', 'match']) assert.equal(count(r, id), 1, id);
  for (const id of ['matchTb', 'proChampionTb', 'limitTb']) assert.equal(count(r, id), 0, id);
  // 7-5 in the tiebreak is still clinical (only 7 points won), 8-6 isn't
  const er = { w: 0, text: 'Winner' };
  r = playPts('set', [...toSixAll(), 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0]);
  assert.deepEqual(plain(r.m.setLog[0]), [7, 6, 7, 5]);
  assert.equal(count(r, 'clinicalTb'), 1);
  assert.equal(count(r, 'goldenTb'), 0);
  r = playPts('set', [...toSixAll(), 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 1, 0, 0]);
  assert.deepEqual(plain(r.m.setLog[0]), [7, 6, 8, 6]);
  assert.equal(count(r, 'clinicalTb'), 0);
  // an unforced error in the set before the tiebreak doesn't stop a tiebreak Machine
  const pre = toSixAll(); pre[4] = { w: 1, text: 'Out' };
  r = playPts('set', [...pre, ...Array(7).fill(0)]);
  assert.equal(count(r, 'machineTb'), 1);
  // no winners or aces in the tiebreak (its points won on their errors): Pushed to the Limit
  const theirErr = { w: 0, text: 'Net' };
  r = playPts('set', [...toSixAll(), ...Array(7).fill(theirErr)]);
  assert.equal(count(r, 'limitTb'), 1);
  assert.equal(count(r, 'demolitionTb'), 0);
  // a tiebreak lost: nothing for it, though seven winners still make a Demolition
  r = playPts('set', [...toSixAll(), er, er, er, er, er, er, 1, 1, 1, 1, 1, 1, er, 1, 1, 1]);
  assert.equal(r.m.winner, 1);
  for (const id of ['goldenTb', 'clinicalTb', 'machineTb', 'limitTb']) assert.equal(count(r, id), 0, id);
  assert.equal(count(r, 'demolitionTb'), 1);
  // not on Club for the Pro ones; Clinical counts at any level
  r = playPts('set', [...toSixAll(), ...Array(7).fill(0)], 'club');
  assert.equal(count(r, 'clinicalTb'), 1);
  assert.equal(count(r, 'goldenTb') + count(r, 'machineTb'), 0);
});

test('each set of a best of 3 earns the one-set versions, judged on that set alone', () => {
  // first set lost, second 6-3 from 0-3 down, third lost: a set Comeback, no match ones
  const love = (w, n) => Array(n * 4).fill(w);
  let r = playPts('bo3', [...love(1, 6), ...love(1, 3), ...love(0, 6), ...love(1, 6)]);
  assert.equal(r.m.winner, 1);
  assert.equal(count(r, 'comeback'), 1);
  // 3 love games lost in that set: no No Love for it, but 24 points won is a set Clinical
  assert.equal(count(r, 'noLove'), 0);
  assert.equal(count(r, 'clinical'), 1);
  assert.equal(count(r, 'matchBo3') + count(r, 'match'), 0);
  // a set tiebreak in a best of 3 counts too
  r = playPts('bo3', [...toSixAll(), ...Array(7).fill(0)]);
  assert.equal(count(r, 'goldenTb'), 1);
  // that set had 31 winners: a set Demolition (at 25), not the 50 for the match
  assert.equal(count(r, 'demolition'), 1);
  assert.equal(count(r, 'demolitionBo3'), 0);
});

test('6-6 goes to a first-to-7, win-by-2 tiebreak with the serve alternating every two points', () => {
  const CT = loadEngine();
  const m = CT.createMatch(0);
  for (let i = 0; i < 6; i++) { win(CT, m, 0, 4); win(CT, m, 1, 4); }
  assert.equal(m.tiebreak, true);
  const first = CT.currentServer(m);
  const servers = [];
  for (let i = 0; i < 6; i++) { servers.push(CT.currentServer(m)); CT.awardPoint(m, i % 2); }
  assert.deepEqual(plain(servers), [first, 1 - first, 1 - first, first, first, 1 - first]);
  // 3-3: to 6-6, then 8-6
  win(CT, m, 0, 3); win(CT, m, 1, 3);
  assert.equal(m.over, false);
  CT.awardPoint(m, 1);
  assert.equal(m.over, false, '7-6 is not enough');
  CT.awardPoint(m, 1);
  assert.equal(m.over, true);
  assert.equal(m.winner, 1);
  assert.deepEqual(plain(m.games), [6, 7]);
});

// ---------------- physics and shots ----------------
test('ball flight is deterministic', () => {
  const CT = loadEngine();
  const pos = { x: 1, y: -11, z: 1 }, vel = { x: -1, y: 25, z: 4 };
  const fly = () => plain(CT.flight(pos, vel, 0.6, 0.2));
  assert.deepEqual(fly(), fly());
  assert.ok(fly().land.y > 0, 'it crosses the net');
});

// A game with side 0 about to hit a ball at (x, y, z).
function atContact(CT, ch, x, y, z) {
  const g = CT.createGame({ p0: ch, p1: 'philosopher', control: ['human', 'cpu'] });
  const p = g.players[0];
  g.phase = 'rally';
  p.x = x - 0.8; p.y = y - 0.35; p.moving = false;
  g.ball = Object.assign(CT.makeBall(), { pos: { x, y, z }, vel: { x: 0, y: -12, z: -1 }, active: true, inFlight: true, bounces: 1, lastHitter: 1 });   // (12 m/s along the ground: a typical rally ball, so the windows are as set)
  return { g, p };
}

test('a perfectly timed swipe lands in, whoever hits it and wherever it is aimed', () => {
  const CT = loadEngine();
  let n = 0;
  for (const ch of ['octopus', 'philosopher']) {
    for (const x of [-3.5, 0, 3.5]) {
      for (const z of [0.6, 1.0, 1.6]) {
        for (const landX of [-3.6, 0, 3.6]) {
          for (const pace of [0.2, 0.6, 1]) {
            for (const spinDir of [1, -1]) {
              const { g, p } = atContact(CT, ch, x, -12.5, z);
              const shot = CT._computeShot(g, p, { aim: 0, landX, pace, spinDir, curve: 0, depth: 1 }, 0);
              const fl = CT.flight(shot.pos, shot.vel, shot.spin, shot.side);
              assert.ok(fl.land.y > 0 && CT.inSingles(fl.land.x, fl.land.y),
                `${ch} from x=${x} z=${z} to ${landX} at pace ${pace} spin ${spinDir} landed at ${fl.land.x.toFixed(2)}, ${fl.land.y.toFixed(2)}`);
              n++;
            }
          }
        }
      }
    }
  }
  assert.equal(n, 324);
});

// shots swiped `e` timing windows late (early: negative) by each character
// at each pace, and where they went; vz: the ball's vertical speed at contact
function mistimed(CT, e, { ids = ['octopus', 'philosopher'], paces = [0.3, 0.5, 0.8, 1], z = 1, vz = 0, landXs = [-3.6, 0, 3.6] } = {}) {
  const r = { in: 0, net: 0, long: 0, wide: 0, total: 0, up: [] };
  for (const id of ids) for (const x of [-3, 0, 3]) for (const landX of landXs) for (const pace of paces) {
    const { g, p } = atContact(CT, id, x, -12.5, z);
    g.ball.vel.z = vz;
    const wing = g.ball.pos.x - p.x >= -0.05 ? 'fh' : 'bh';
    const shot = CT._computeShot(g, p, { aim: 0, landX, pace, spinDir: 1, curve: 0, depth: 1 }, e * p.ch.window[wing]);
    const fl = CT.flight(shot.pos, shot.vel, shot.spin, shot.side);
    r.total++;
    r.up.push(Math.atan2(shot.vel.z, Math.hypot(shot.vel.x, shot.vel.y)) * 180 / Math.PI);
    r[fl.netClear < 0 ? 'net' : fl.land.y > CT.COURT.HL ? 'long' : Math.abs(fl.land.x) > CT.COURT.SW ? 'wide' : 'in']++;
  }
  return r;
}

test('swiping two timing windows late misses more often than perfect timing', () => {
  const CT = loadEngine();
  const good = mistimed(CT, 0), late = mistimed(CT, 2);
  assert.equal(good.in, good.total);
  assert.ok(late.in < late.total, 'mistiming should cost something');
  assert.ok(late.in > 0, 'but not every ball');
});

test('a late swing goes into the net and an early one flies long, always by the same amount', () => {
  const CT = loadEngine();
  const late = mistimed(CT, 1.5, { paces: [1], landXs: [0] }), early = mistimed(CT, -1.5, { paces: [1], landXs: [0] });
  assert.ok(late.net > 0 && late.long === 0, JSON.stringify(late));
  assert.ok(early.long > 0 && early.net === 0, JSON.stringify(early));
  assert.deepEqual(mistimed(CT, 1.5, { paces: [1], landXs: [0] }), late, 'nothing about it is random');
});

// how the CPU (side 1) answers a ball it has time for, with side 0 standing
// at `oppY` on their own half: the shots it picks over many tries
function cpuAnswers(CT, id, y, oppX, oppY, n = 120) {
  const shots = [];
  for (let i = 0; i < n; i++) {
    const g = CT.createGame({ p0: id === 'octopus' ? 'philosopher' : 'octopus', p1: id, ...levelOpts(CT, 'pro'), control: ['human', 'cpu'] });
    const [o, c] = g.players;
    Object.assign(o, { x: oppX, y: oppY, moving: false });
    Object.assign(c, { x: 0, y, plan: { slack: 0.5 } });
    Object.assign(g.ball, { pos: { x: -0.7, y: y - 0.35, z: 1 }, vel: { x: 0, y: 12, z: 0 }, bounces: 1, active: true, inFlight: true, lastHitter: 0 });
    g.phase = 'rally';
    CT._cpuHit(g, c);
    const fl = CT.flight(g.ball.pos, g.ball.vel, g.ball.spin, g.ball.side);
    shots.push({ x: fl.land.x, y: fl.land.y, kmh: Math.hypot(g.ball.vel.x, g.ball.vel.y) * 3.6 });
  }
  return shots;
}

test('the CPU Philosopher drops it short on a deep opponent far more than Octopus, from inside the court', () => {
  const CT = loadEngine(4);
  const drops = (id, y) => cpuAnswers(CT, id, y, 0, -14.4).filter((s) => Math.abs(s.y) < 5).length;
  const ph = drops('philosopher', 9.5), oc = drops('octopus', 9.5);
  assert.ok(ph > 20 && ph > oc * 3, `Philosopher ${ph}, Octopus ${oc} of 120`);
  // never from the baseline
  assert.equal(drops('philosopher', 12.9), 0);
});

test('the CPU Philosopher steps into the court to drop a mid-depth ball; Octopus waits for it', () => {
  const CT = loadEngine(4);
  // a ball bouncing 8.5 m from the net with him waiting behind the baseline and them deep
  const plans = (id) => {
    let inside = 0, drop = 0;
    for (let i = 0; i < 60; i++) {
      const g = CT.createGame({ p0: 'octopus', p1: id, ...levelOpts(CT, 'pro'), control: ['human', 'cpu'] });
      const [o, c] = g.players;
      Object.assign(o, { x: 0, y: -13.4, moving: false });
      Object.assign(c, { x: 0, y: 12.9 });
      Object.assign(g.ball, { pos: { x: 0, y: -12, z: 1 }, vel: { x: 0, y: 18, z: 6 }, spin: 0, bounces: 0, active: true, inFlight: true, lastHitter: 0, isServe: false });
      g.phase = 'rally';
      CT._cpuPlan(g, c);
      if (c.plan.y < 10.5) inside++;
      if (c.plan.drop) { drop++; assert.ok(c.plan.y < 10.5); }
    }
    return { inside, drop };
  };
  const ph = plans('philosopher'), oc = plans('octopus');
  assert.ok(ph.drop > 25, JSON.stringify(ph));
  assert.ok(oc.inside < 10 && oc.drop === 0, JSON.stringify(oc));
});

test('the CPU Octopus passes a net player hard and wide', () => {
  const CT = loadEngine(4);
  const hard = (id) => cpuAnswers(CT, id, 14, 0, -3.2).filter((s) => s.kmh > 85 && Math.abs(s.x) > 2.8).length;
  const oc = hard('octopus');
  assert.ok(oc > 60, `${oc} of 120 were hard and wide`);
});

test('the CPU Octopus drops it at the feet of a player still coming in', () => {
  const CT = loadEngine(4);
  const low = (y) => cpuAnswers(CT, 'octopus', 14, 0, y).filter((s) => Math.abs(s.x) < 1.5 && Math.abs(s.y) < 8).length;
  const coming = low(-6), there = low(-3.2);
  assert.ok(coming > 35, `${coming} of 120 at someone 6 m from the net`);
  assert.ok(there < 10, `${there} of 120 at someone already there`);
});

test('a pass is a different choice of shot, never better timing', () => {
  const mistimed = (oppY) => {
    const CT = loadEngine(4);
    let sum = 0;
    for (let i = 0; i < 300; i++) {
      const g = CT.createGame({ p0: 'philosopher', p1: 'octopus', ...levelOpts(CT, 'pro'), control: ['human', 'cpu'], onEvent: (t, d) => { if (t === 'hit') sum += Math.abs(d.errMs); } });
      const [o, c] = g.players;
      Object.assign(o, { x: 0, y: oppY, moving: false });
      Object.assign(c, { x: 0, y: 14, plan: { slack: 0.5 } });
      Object.assign(g.ball, { pos: { x: -0.7, y: 13.65, z: 1 }, vel: { x: 0, y: 12, z: 0 }, bounces: 1, active: true, inFlight: true, lastHitter: 0 });
      g.phase = 'rally';
      CT._cpuHit(g, c);
    }
    return sum / 300;
  };
  const pass = mistimed(-3.2), rally = mistimed(-13);
  assert.ok(rally > 0 && pass >= rally * 0.95, `pass ${pass}, rally ${rally}`);
});

test('Octopus, deeper to return serve, also waits wider, on the side the serve goes to', () => {
  const CT = loadEngine();
  const at = (id) => { const p = CT.createGame({ p0: 'philosopher', p1: id, control: ['human', 'cpu'], firstServer: 0 }); return { p: p.players[1], sign: p.serveBox.sign }; };
  const o = at('octopus'), h = at('philosopher');
  assert.ok(Math.abs(o.p.y) > Math.abs(h.p.y) && Math.abs(o.p.x) > Math.abs(h.p.x) + 0.5);
  assert.equal(Math.sign(o.p.x), o.sign);
  // about as far from the line of a serve down the T as from one out wide
  const server = -0.7, reach = (u) => server + (u - server) * (CT.COURT.HL + 0.3 + Math.abs(o.p.y)) / (CT.COURT.HL + 0.3 + 6);
  const x = Math.abs(o.p.x);
  assert.ok(Math.abs((reach(3.7) - x) - (x - reach(0.3))) < 0.6, `${reach(0.3)} < ${x} < ${reach(3.7)}`);
});

test('a clean soft shot always reaches the far side, however low and far out it is hit', () => {
  const CT = loadEngine();
  for (const who of ['philosopher', 'octopus']) for (const bounces of [0, 1]) for (const spinDir of [1, -1])
    for (const y of [-2, -4, -6, -7, -8, -10, -12]) for (const z of [0.15, 0.4, 0.7, 1.1]) for (const depth of [0, 0.2, 0.5]) {
      const g = CT.createGame({ p0: who, p1: 'octopus', control: ['human', 'cpu'] }), p = g.players[0];
      Object.assign(p, { x: 0, y, from: 11, moving: false });
      Object.assign(g.ball, { pos: { x: 0.75, y, z }, vel: { x: 0, y: -15, z: -1 }, bounces, active: true, inFlight: true, lastHitter: 1 });
      g.phase = 'rally';
      const shot = CT._computeShot(g, p, { aim: 0, landX: 0, pace: 0.1, spinDir, curve: 0, depth }, 0);
      const f = CT.flight(shot.pos, shot.vel, shot.spin, shot.side);
      assert.ok(f.netClear > 0 && f.land.y > 0 && f.land.y < CT.COURT.HL, `${who} ${shot.kind} from ${-y} m, ${z} m up, depth ${depth}: lands at ${f.land.y}`);
    }
});

test("Philosopher's backspin drop volley drops just past the net and dies there", () => {
  const CT = loadEngine();
  const drop = (who, y, z, e = 0) => {
    const g = CT.createGame({ p0: who, p1: 'octopus', control: ['human', 'cpu'] }), p = g.players[0];
    Object.assign(p, { x: 0, y, from: -y, moving: false });
    Object.assign(g.ball, { pos: { x: 0.75, y, z }, vel: { x: 0, y: -17, z: -1 }, bounces: 0, active: true, inFlight: true, lastHitter: 1 });
    g.phase = 'rally';
    const shot = CT._computeShot(g, p, { aim: 0, landX: 0, pace: 0.2, spinDir: -1, curve: 0, depth: 0.1 }, e * p.ch.window.fh);
    const b = Object.assign(CT.makeBall(), { pos: { ...shot.pos }, vel: { ...shot.vel }, spin: shot.spin, side: shot.side, active: true, inFlight: true });
    const out = { overNet: null, lands: [] };
    for (let i = 0; i < 1200 && out.lands.length < 2 && !b.netted; i++) {
      const was = b.pos.y, ev = CT.stepBall(b, CT.PHYS.DT);
      if (was < 0 && b.pos.y >= 0) out.overNet = b.pos.z;
      if (ev === 'bounce') out.lands.push(b.pos.y);
    }
    return Object.assign(out, { netted: b.netted });
  };
  for (const y of [-2, -3.5, -5]) for (const z of [0.5, 0.9, 1.25]) {
    const d = drop('philosopher', y, z);
    assert.ok(!d.netted && d.overNet < 1.4, `skims the tape from ${-y} m, ${z} m up`);
    assert.ok(d.lands[0] < 2.8 && d.lands[1] < 4.2, `and dies there, not at ${d.lands}`);
  }
  assert.ok(drop('octopus', -3.5, 0.9).lands[1] > 5, 'Octopus has no such touch');
  const early = drop('philosopher', -3.5, 0.9, -1), clean = drop('philosopher', -3.5, 0.9);
  assert.ok(early.overNet > clean.overNet + 0.05, 'swung early, it sits up higher');
  assert.ok(drop('philosopher', -3.5, 0.9, 1).netted, 'and late, it finds the net');
});

test('a volley off the shoelaces is only hard for someone still coming in when it was hit', () => {
  const CT = loadEngine();
  const volley = (from, z, err) => {
    const g = CT.createGame({ p0: 'philosopher', p1: 'octopus', control: ['human', 'cpu'] }), p = g.players[0];
    Object.assign(p, { x: 0, y: -4.5, from, moving: false });
    Object.assign(g.ball, { pos: { x: 0.75, y: -4.15, z }, vel: { x: 0, y: -17, z: -3 }, bounces: 0, active: true, inFlight: true, lastHitter: 1 });
    g.phase = 'rally';
    return CT._computeShot(g, p, { aim: 0, landX: 0, pace: 0.5, spinDir: 1, curve: 0, depth: 0.8 }, err);
  };
  const off = (from, z) => Math.abs(volley(from, z, 0.04).e);
  assert.ok(off(8, 0.35) > off(3.2, 0.35) * 2, 'harder to time on the way in');
  assert.equal(off(8, 0.9), off(3.2, 0.9), 'but not a higher ball');
  assert.equal(volley(8, 0.35, 0).e, 0, 'and well timed, it is no worse');
  const speed = (s) => Math.hypot(s.vel.x, s.vel.y);
  assert.ok(speed(volley(8, 0.35, 0)) < speed(volley(3.2, 0.35, 0)), 'it comes off slower');
});

test('no shot hides: a player on automove reads a pass as fast as any other shot', () => {
  const CT = loadEngine(4);
  for (const slack of [0.1, 0.6]) for (let i = 0; i < 20; i++) {
    const g = CT.createGame({ p0: 'philosopher', p1: 'octopus', ...levelOpts(CT, 'pro'), control: ['human', 'cpu'], autoMove: [true, false] });
    const [o, c] = g.players;
    Object.assign(o, { x: 0, y: -3.2, moving: false });
    Object.assign(c, { x: 0, y: 14, plan: { slack } });
    Object.assign(g.ball, { pos: { x: -0.7, y: 13.65, z: 1 }, vel: { x: 0, y: 12, z: 0 }, bounces: 1, active: true, inFlight: true, lastHitter: 0 });
    g.phase = 'rally';
    CT._cpuHit(g, c);
    assert.ok(o.reactUntil - g.time < 0.25, `${o.reactUntil - g.time}`);
  }
});

test("Philosopher's full-pace forehand keeps enough topspin to kick up", () => {
  const CT = loadEngine();
  const spin = (id) => {
    const { g, p } = atContact(CT, id, -1.5, -12.5, 1);
    return Math.abs(CT._computeShot(g, p, { aim: 0, landX: 0, pace: 1, spinDir: 1, curve: 0, depth: 1 }, 0).spin);
  };
  assert.ok(spin('philosopher') > spin('octopus') * 2, `${spin('philosopher')} v ${spin('octopus')}`);
});

// a Pro CPU at `cx`, that has seen the player's rally shots land at `u`
// (1 = the x = SW sideline), just before the player hits from `px`
function guessing(CT, { u = 0, cx = 0, px = 0, level = 'pro' }) {
  const g = CT.createGame({ p0: 'philosopher', p1: 'octopus', ...levelOpts(CT, level), control: ['human', 'cpu'] });
  const [o, c] = g.players;
  Object.assign(o, { x: px, y: -13, tx: px, ty: -13 }); Object.assign(c, { x: cx, y: 14, tx: cx, ty: 14 });
  g.scout[0].aim = { fh: { n: 5, u }, bh: { n: 5, u }, open: { n: 0, u: 0 } };
  Object.assign(g.ball, { pos: { x: px + 0.5, y: -10, z: 1 }, vel: { x: 0, y: -15, z: 0 }, bounces: 1, active: true, inFlight: true, lastHitter: 1 });
  g.phase = 'rally';
  for (let i = 0; i < 6; i++) CT.updateGame(g, 1 / 60);
  return { g, c, moved: c.tx - cx };
}

test('a CPU that has both sides covered waits for the shot, however one-sided the player has been', () => {
  const CT = loadEngine();
  for (const u of [0.95, -0.95]) assert.equal(guessing(CT, { u }).moved, 0);
});

test('defending, a CPU that cannot cover both sides sets off for one of them', () => {
  const CT = loadEngine();
  assert.ok(guessing(CT, { cx: 4.5 }).moved < -1, 'the side it would lose');
  assert.equal(guessing(CT, { cx: 4.5, u: 0.95 }).moved, 0, 'unless they always hit to the side it is on');
  assert.equal(guessing(CT, { cx: 4.5, level: 'chill' }).moved, 0, 'Chill hardly thinks ahead');
});

test('Octopus reads habits better: a half-marked one fools Philosopher, not him', () => {
  const CT = loadEngine();
  const octo = CT.CHARACTERS.octopus.tactics, read = octo.read;
  assert.ok(read > CT.CHARACTERS.philosopher.tactics.read);
  assert.equal(guessing(CT, { px: -3.5, u: 0.5 }).moved, 0);
  octo.read = 0;
  assert.ok(guessing(CT, { px: -3.5, u: 0.5 }).moved > 1, 'without it he goes for it');
  octo.read = read;
});

test('attacking, it reads a clear habit of a player pulled wide', () => {
  const CT = loadEngine();
  assert.ok(guessing(CT, { px: -3.5, u: 0.9 }).moved > 1);
  assert.equal(guessing(CT, { px: -3.5, u: 0.1 }).moved, 0, 'no habit, no guess');
});

test('guessing wrong leaves the CPU on the wrong foot; guessing right saves its reaction time', () => {
  const CT = loadEngine();
  const wait = (landX) => {
    const { g, c } = guessing(CT, { cx: 4.5 }), p = g.players[0];
    Object.assign(g.ball.pos, { x: p.x + 0.6, y: p.y + 0.35, z: 1 });
    CT._applyShot(g, p, CT._computeShot(g, p, { aim: 0, landX, pace: 0.9, spinDir: 1, curve: 0, depth: 1 }, 0));
    return c.reactUntil - g.time;
  };
  const right = wait(-3.5), wrong = wait(3.9);
  assert.ok(right <= 0.01, `right ${right}`);
  assert.ok(wrong > right + 0.2, `wrong ${wrong}`);
});

test('a Pro Philosopher at the net finishes the point off an easy ball', () => {
  let won = 0, wide = 0, smashed = 0;
  const n = 24;
  for (let i = 0; i < n; i++) {
    const CT = loadEngine(40 + i), high = i % 2 === 1;
    let first = null, over = null;
    const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'cpu'], autoMove: [true, false], ...levelOpts(CT, 'pro'),
      onEvent: (t, d) => { if (t === 'hit' && d.side === 1 && !first) first = d; if (t === 'point') over = d; } });
    const [o, c] = g.players;
    Object.assign(o, { x: 0, y: -13, tx: 0, ty: -13 });
    Object.assign(c, { x: 0, y: 3.2, tx: 0, ty: 3.2, atNet: true });
    Object.assign(g.ball, { pos: { x: 0.5, y: -12.6, z: 1 }, vel: { x: 0, y: -15, z: 0 }, bounces: 1, active: true, inFlight: true, lastHitter: 1 });
    g.phase = 'rally';
    CT._applyShot(g, o, CT._computeShot(g, o, { aim: 0, landX: (i % 5 - 2) * 0.9, curve: 0, depth: 1, pace: 0.3, spinDir: 1, clear: high ? 2.5 : 0.3 }, 0));
    for (let k = 0; k < 480 && !first; k++) CT.updateGame(g, 1 / 120);
    if (first.kind === 'overhead') smashed++;
    if (Math.abs(CT.flight(g.ball.pos, g.ball.vel, g.ball.spin, g.ball.side).land.x) > 2.2) wide++;
    const bot = makeBot(CT, g, 0, 0.5, CT.rand);
    for (let k = 0; k < 3600 && !over; k++) { bot(); CT.updateGame(g, 1 / 60); }
    if (over && over.winner === 1) won++;
  }
  assert.equal(smashed, n / 2, 'every high ball is smashed');
  assert.ok(wide > n * 0.6, `${wide} of ${n} put away wide`);
  assert.ok(won > n * 0.75, `${won} of ${n} points won`);
});

test('a stretched CPU Octopus floats it back and hardly ever nets it', () => {
  const CT = loadEngine(4);
  let net = 0;
  for (let i = 0; i < 100; i++) {
    const g = CT.createGame({ p0: 'philosopher', p1: 'octopus', ...levelOpts(CT, 'club'), control: ['human', 'cpu'] });
    const [o, c] = g.players;
    Object.assign(o, { x: 0, y: -13 });
    Object.assign(c, { x: 3, y: 14, plan: { slack: 0 } });
    Object.assign(g.ball, { pos: { x: 1.6, y: 13.65, z: 0.6 }, vel: { x: 4, y: 22, z: -1 }, bounces: 1, active: true, inFlight: true, lastHitter: 0 });
    g.phase = 'rally';
    CT._cpuHit(g, c);
    if (CT.flight(g.ball.pos, g.ball.vel, g.ball.spin, g.ball.side).netClear < 0) net++;
  }
  assert.ok(net <= 15, `${net} of 100 in the net`);
});

test("Octopus's flat swing loses less height to mistiming than Philosopher's", () => {
  const CT = loadEngine();
  const tilt = (id, e) => {
    const one = { ids: [id], paces: [1], landXs: [0] };
    return Math.abs(mistimed(CT, e, one).up[0] - mistimed(CT, 0, one).up[0]);
  };
  for (const e of [-1.2, 1.2]) assert.ok(tilt('octopus', e) < tilt('philosopher', e) * 0.85, `${tilt('octopus', e)} v ${tilt('philosopher', e)}`);
});

test('the same mistiming costs more against a fast ball than a slow one', () => {
  const CT = loadEngine();
  // (how far the shot tilts, 60 ms late, against a ball going `v` m/s along the ground)
  const tilt = (v) => {
    const up = (err) => {
      const { g, p } = atContact(CT, 'philosopher', 0, -12.5, 1);
      g.ball.vel.y = -v;
      const shot = CT._computeShot(g, p, { aim: 0, landX: 0, pace: 1, spinDir: 1, curve: 0, depth: 1 }, err);
      return Math.atan2(shot.vel.z, Math.hypot(shot.vel.x, shot.vel.y));
    };
    return up(0) - up(0.06);
  };
  assert.ok(tilt(20) > tilt(12) * 1.5 && tilt(12) > tilt(7) * 1.5, [tilt(7), tilt(12), tilt(20)].join(' '));
});

test('a falling ball makes mistiming worse and a rising one milder', () => {
  const CT = loadEngine(), one = { ids: ['philosopher'], paces: [1], landXs: [0] };
  const drop = (vz) => mistimed(CT, 0, { ...one, vz }).up[0] - mistimed(CT, 1, { ...one, vz }).up[0];
  assert.ok(drop(-3) > drop(0) && drop(0) > drop(3) && drop(3) > 0, [drop(-3), drop(0), drop(3)].join(' '));
});

test('a slower ball with more topspin survives mistiming that a flat full-pace one does not', () => {
  const CT = loadEngine();
  for (const e of [-1.5, 1.5]) {
    const spin = mistimed(CT, e, { ids: ['philosopher'], paces: [0.4] }), flat = mistimed(CT, e, { ids: ['philosopher'], paces: [1] });
    assert.ok(spin.in > flat.in, JSON.stringify([e, spin, flat]));
  }
});

test('a slow upward swipe lobs high and deep, and lands in', () => {
  const CT = loadEngine();
  const { g, p } = atContact(CT, 'octopus', 0, -12.5, 1.0);
  const shot = CT._computeShot(g, p, { aim: 0, landX: 0, pace: 0.3, spinDir: 1, curve: 0, depth: 1, lob: true }, 0);
  const fl = CT.flight(shot.pos, shot.vel, shot.spin, shot.side);
  assert.equal(shot.lob, true);
  const peak = shot.pos.z + (shot.vel.z * shot.vel.z) / (2 * 9.81);
  assert.ok(peak > 4.5, `lob peaks at ${peak}`);
  assert.ok(CT.inSingles(fl.land.x, fl.land.y) && fl.land.y > CT.COURT.SL, 'deep and in');
  const rise = Math.atan2(shot.vel.z, Math.hypot(shot.vel.x, shot.vel.y)) * 180 / Math.PI;
  assert.ok(Math.abs(rise - 35) < 0.5, `it leaves at ${rise} degrees`);
});

test('an early lob flies long and a late one drops short, about as far off as a full-pace drive', () => {
  for (const id of ['octopus', 'philosopher']) {
    const CT = loadEngine();
    const { g, p } = atContact(CT, id, 0, -11.6, 1.0);
    const shot = (lob, w) => {
      const input = { aim: 0, landX: 0, pace: lob ? 0.5 : 1, spinDir: 1, curve: 0, depth: 1, lob };
      let lo = -1, hi = 1, s;   // the swipe time that is `w` windows off
      for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; s = CT._computeShot(g, p, input, m); if (s.e < w) lo = m; else hi = m; }
      const { x, y } = CT.flight(s.pos, s.vel, s.spin, s.side).land;
      return { x, y };
    };
    const [early2, early, good, late, late2] = [-2, -1, 0, 1, 2].map((w) => shot(true, w));
    assert.ok(early.y > CT.COURT.HL && early2.y > early.y + 2, `${id} early: ${early.y}, ${early2.y}`);
    assert.ok(good.y < CT.COURT.HL - 1, `${id} clean: ${good.y}`);
    assert.ok(late.y < good.y - 1 && late2.y < late.y - 3 && late2.y > 1, `${id} late: ${late.y}, ${late2.y}`);
    for (const w of [-1, 1]) {
      const lob = shot(true, w), drive = shot(false, w);
      assert.ok(Math.abs(lob.y - drive.y) < 1.5, `${id} ${w}: lob ${lob.y}, drive ${drive.y}`);
      assert.ok(Math.abs(Math.abs(lob.x) - Math.abs(drive.x)) < 0.3 && lob.x * drive.x > 0, `${id} ${w}: drifts ${lob.x}, drive ${drive.x}`);
    }
  }
});

// Swipe a lob `late` seconds after the ball reaches the contact plane.
function lobLate(CT, input, late) {
  let hit = null;
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'feeder'], autoMove: [true, false], timeScale: 0.75,
    drill: { reps: 0, wing: 'fh' }, onEvent: (t, e) => { if (t === 'hit' && e.side === 0) hit = e; } });
  const p = g.players[0];
  let crossedAt = null;
  for (let i = 0; i < 60 * 10 && !hit; i++) {
    CT.updateGame(g, 1 / 60);
    if (crossedAt === null && p.cross) crossedAt = g.wall;
    if (crossedAt !== null && g.wall - crossedAt >= late) { CT.requestSwipe(g, 0, input); break; }
  }
  return hit;
}

test('a lob is timed from when the finger lifts, like any other shot', () => {
  const CT = loadEngine(), swipe = CT.Input.swipeToInput([{ x: 0, y: 140, t: 0 }, { x: 0, y: 0, t: 400 }], 400);
  assert.equal(swipe.lob, true);
  const timed = lobLate(CT, swipe, 0);
  assert.ok(timed && timed.spin === 'Lob' && timed.perfect, JSON.stringify(timed));
  const late = lobLate(CT, swipe, 0.15);
  assert.ok(!late || !late.perfect, 'lifting well after the ball arrives is late');
});

// The ball machine's first feed, then a swipe `at` seconds after the ball
// reaches the player (negative = before, timed from the feed leaving).
function swipeFeed(CT, at) {
  const whiffs = [];
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'feeder'], autoMove: [true, false], timeScale: 0.75,
    drill: { reps: 0, wing: 'fh' }, onEvent: (t, e) => { if (t === 'whiff') whiffs.push(e); } });
  const p = g.players[0];
  for (let i = 0; i < 60 * 10 && !whiffs.length; i++) {
    CT.updateGame(g, 1 / 60);
    const fed = g.phase === 'rally' && g.ball.inFlight && g.ball.lastHitter === 1;
    if (at < 0 ? fed && g.time - g.lastHitT >= 0.05 : p.cross && g.wall >= p.cross.wall + at) CT.requestSwipe(g, 0, { aim: 0, pace: 0.6, spinDir: 1, curve: 0 });
    if (p.cross && p.cross.wall === undefined) p.cross.wall = g.wall;
  }
  return { p, whiffs };
}

test('a swipe that is far too early or too late still swings the racket', () => {
  const CT = loadEngine();
  for (const [at, reason] of [[-1, 'Too early'], [0.4, 'Too late']]) {
    const { p, whiffs } = swipeFeed(CT, at);
    assert.equal(whiffs[0] && whiffs[0].reason, reason);
    assert.ok(p.swing >= 0 && (p.swingWing === 'fh' || p.swingWing === 'bh'), `${reason}: swing ${p.swing} ${p.swingWing}`);
  }
});

// A fast ball (25 m/s) at side 0's forehand, swiped `late` game seconds after
// it reaches them. Returns what the swipe did: 'hit' or the whiff's reason.
function swipeLate(CT, late) {
  let did = null;
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'cpu'], timeScale: 1,
    onEvent: (t, d) => { if (t === 'whiff') did = d.reason; if (t === 'hit' && d.side === 0) did = 'hit'; } });
  const p = g.players[0];
  g.phase = 'rally';
  p.x = 0; p.y = -12;
  g.ball = Object.assign(CT.makeBall(), { pos: { x: 0.8, y: -4, z: 0.9 }, vel: { x: 0, y: -25, z: 3 }, active: true, inFlight: true, bounces: 1, lastHitter: 1 });
  for (let i = 0; i < 240 && !did; i++) {
    CT.updateGame(g, 1 / 120);
    if (p.cross && g.time - p.cross.t >= late) { CT.requestSwipe(g, 0, { aim: 0, pace: 0.6, spinDir: 1, curve: 0 }); break; }
  }
  return did;
}

test('a late swipe at a ball that came right to you says too late, not out of reach', () => {
  const CT = loadEngine();
  assert.equal(swipeLate(CT, 0.1), 'hit');
  // inside the timing window, but the ball has flown on past the racket by now
  for (const late of [0.16, 0.2, 0.24]) assert.equal(swipeLate(CT, late), 'Too late', `${late} s late`);
});

test('a swipe at a serve before it bounces is too early, not ignored', () => {
  const CT = loadEngine(5);
  const whiffs = [];
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'cpu'], firstServer: 1, ...levelOpts(CT, 'club'),
    onEvent: (t, d) => { if (t === 'whiff' && d.side === 0) whiffs.push(d.reason); } });
  const p = g.players[0];
  let swiped = false;
  for (let i = 0; i < 60 * 10 && !swiped; i++) {
    CT.updateGame(g, 1 / 60);
    const b = g.ball;
    if (g.phase === 'rally' && b.isServe && b.bounces === 0 && b.lastHitter === 1 && g.time - g.lastHitT > 0.1) {
      CT.requestSwipe(g, 0, { aim: 0, pace: 0.6, spinDir: 1, curve: 0 });
      swiped = true;
    }
  }
  assert.ok(swiped, 'the CPU served');
  assert.deepEqual(plain(whiffs), ['Too early']);
  assert.ok(p.swing >= 0, 'and the racket swings');
});

test('the landing mark shows where a serve will bounce from the moment it is struck', () => {
  const CT = loadEngine(5);
  let bounce = null;
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'cpu'], firstServer: 1, ...levelOpts(CT, 'club'),
    onEvent: (t, d) => { if (t === 'bounce' && !bounce) bounce = d; } });
  let mark = null;
  for (let i = 0; i < 240 * 10 && !bounce; i++) {
    CT.updateGame(g, 1 / 240);
    if (g.phase === 'rally' && g.ball.isServe && !mark) {
      mark = CT.landingFor(g, 0);
      assert.equal(CT.landingFor(g, 1), null, 'not for the server');
    }
  }
  assert.ok(bounce, 'the serve bounced');
  assert.ok(mark, 'the mark showed before the bounce');
  assert.ok(Math.hypot(mark.x - bounce.x, mark.y - bounce.y) < 0.05, `mark ${mark.x},${mark.y} vs bounce ${bounce.x},${bounce.y}`);
  assert.equal(CT.landingFor(g, 0), null, 'and goes once it has bounced');
  // a serve on its way into the net shows none
  const g2 = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'cpu'], firstServer: 1, ...levelOpts(CT, 'club') });
  while (!(g2.phase === 'rally' && g2.ball.isServe)) CT.updateGame(g2, 1 / 240);
  assert.ok(CT.landingFor(g2, 0));
  g2.ball.vel.z = -8;
  assert.equal(CT.landingFor(g2, 0), null);
});

test('a swipe so fast it overhits says so', () => {
  const CT = loadEngine();
  const shots = [];
  for (const over of [0, 0.5]) {
    const { g, p } = atContact(CT, 'octopus', 0, -12.5, 1);
    g.onEvent = (t, d) => { if (t === 'hit') shots.push(d); };
    CT._applyShot(g, p, CT._computeShot(g, p, { aim: 0, landX: 0, pace: 1, over, spinDir: 1, curve: 0, depth: 1 }, 0));
  }
  assert.deepEqual(shots.map((d) => d.overhit), [false, true]);
});

// Side 1 hits a ball that lands at (x, y) on side 0's half; where does an
// auto-moving side 0 run?
function chase(CT, x, y) {
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'cpu'], autoMove: [true, false] });
  const p = g.players[0];
  g.phase = 'rally';
  p.x = 0; p.y = -11.5; p.reactUntil = 0;
  const pos = { x: 0, y: 10, z: 1 }, vel = { x: 0, y: -22, z: 2 };
  for (let i = 0; i < 40; i++) {
    const land = CT.flight(pos, vel, 0, 0).land;
    vel.x += (x - land.x) * 0.5; vel.z += (land.y - y) * 0.2;
  }
  g.ball = Object.assign(CT.makeBall(), { pos, vel, active: true, inFlight: true, bounces: 0, lastHitter: 1 });
  CT._cpuPlan(g, p);
  p.g = g;
  return p;
}

test('automove runs at a ball landing just out and lets it go, but not at one well out', () => {
  const CT = loadEngine();
  const edge = CT.COURT.SW;
  const inBall = chase(CT, edge - 0.3, -9);
  assert.ok(!inBall.leaving && inBall.tx > 3, `in: ${inBall.tx} ${inBall.leaving}`);
  const justOut = chase(CT, edge + 0.6, -9);
  assert.ok(justOut.leaving && justOut.tx > 3.5, `just out: ${justOut.tx} ${justOut.leaving}`);
  const wellOut = chase(CT, edge + 2, -9);
  assert.ok(wellOut.leaving && Math.abs(wellOut.tx) <= 2.2, `well out: ${wellOut.tx} ${wellOut.leaving}`);
  const long = chase(CT, 1, -CT.COURT.HL - 0.6);
  assert.ok(long.leaving && long.ty < -CT.COURT.HL, `long: ${long.ty}`);
});

test('automove sets off for a ball that is going into the net, then pulls up when it hits the tape', () => {
  const CT = loadEngine();
  // aimed at (3, -9) but launched too low: it will catch the tape
  const p = chase(CT, 3, -9);
  const g = p.g;
  g.ball.vel.z -= 2.5;
  const fl = CT.flight(g.ball.pos, g.ball.vel, 0, 0);
  assert.ok(fl.netClear < 0, `the ball should be netted (clears by ${fl.netClear})`);
  CT._cpuPlan(g, p);
  assert.ok(p.tx > 1.5, `runs out to the ball as if it clears: ${p.tx}`);
  let netAt = null;
  g.onEvent = (t) => { if (t === 'net' && netAt === null) netAt = { x: p.x, y: p.y }; };
  for (let i = 0; i < 120 && netAt === null; i++) CT.updateGame(g, 1 / 60);
  assert.ok(netAt, 'the ball hit the net');
  assert.ok(netAt.x > 0.3, `already moving toward it when it netted: ${netAt.x}`);
  assert.ok(Math.hypot(p.tx - netAt.x, p.ty - netAt.y) <= 0.55, `pulls up within a stride: ${p.tx}, ${p.ty}`);
  for (let i = 0; i < 60; i++) CT.updateGame(g, 1 / 60);
  assert.ok(Math.hypot(p.x - netAt.x, p.y - netAt.y) <= 0.6, `stopped near where it netted: ${p.x}, ${p.y}`);
});

test('a fast downward swipe still slices with real backspin', () => {
  const CT = loadEngine();
  for (const z of [0.8, 1.6]) {
    const { g, p } = atContact(CT, 'octopus', 0, -12.5, z);
    const shot = CT._computeShot(g, p, { aim: 0, landX: 0, pace: 1, spinDir: -1, curve: 0, depth: 1 }, 0);
    assert.ok(shot.spin < -0.2, `spin ${shot.spin} at z=${z}`);
  }
});

test('being jammed, stretched or on the run counts as mistiming', () => {
  const CT = loadEngine();
  const input = { aim: 0, landX: 0, pace: 0.7, spinDir: 1, curve: 0, depth: 1 };
  const clean = (() => { const { g, p } = atContact(CT, 'octopus', 0, -12.5, 1); return CT._computeShot(g, p, input, 0); })();
  assert.equal(clean.note, '');
  const jam = (() => { const { g, p } = atContact(CT, 'octopus', 0, -12.5, 1); p.x = 0; return CT._computeShot(g, p, input, 0); })();
  assert.equal(jam.note, 'Jammed');
  assert.ok(Math.abs(jam.e) > Math.abs(clean.e));
  const run = (() => { const { g, p } = atContact(CT, 'octopus', 0, -12.5, 1); p.moving = true; p.v = p.ch.speed; return CT._computeShot(g, p, input, 0); })();
  assert.equal(run.note, 'On the run');
});

test('back-to-back power groundstrokes tire you, but attacking the net does not', () => {
  const CT = loadEngine();
  const input = { aim: 0, landX: 0, pace: 0.9, spinDir: 1, curve: 0, depth: 1 };
  // stamina spent hitting these kinds one after another (swings included)
  const cost = (kinds) => {
    const { g, p } = atContact(CT, 'octopus', 0.6, -12.5, 1);
    const base = CT._computeShot(g, p, input, 0);
    for (const kind of kinds) CT._applyShot(g, p, { ...base, pos: { ...base.pos }, kind });
    return 100 - p.stamina;
  };
  const swings = (n) => 0.4 * n;
  // baseline power spam: 3 + 6 + 9
  assert.ok(Math.abs(cost(['power', 'power', 'power']) - (18 + swings(3))) < 1e-6);
  // approach, power volley, smash, power volley: only the approach costs extra
  assert.ok(Math.abs(cost(['power', 'powerVolley', 'overhead', 'powerVolley']) - (3 + swings(4))) < 1e-6);
  // a put-away at the net breaks the run, so the next power groundstroke starts at 3
  assert.ok(Math.abs(cost(['power', 'power', 'volley', 'power']) - (12 + swings(4))) < 1e-6);
});

// ---------------- whole sets ----------------
test('a CPU-vs-CPU set finishes with a valid score, and stamina runs down', () => {
  const CT = loadEngine(7);
  const r = playSet(CT, { p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], extra: levelOpts(CT, 'club') });
  assert.ok(r.finished, 'the set ended');
  const [a, b] = r.games;
  const hi = Math.max(a, b), lo = Math.min(a, b);
  assert.ok((hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6)), `score ${a}-${b}`);
  assert.ok(Math.min(...r.stats.minStamina) < 50, `lowest stamina ${r.stats.minStamina}`);
});

test('a match saved between points resumes at the same score, server and stamina, and plays on to the end', () => {
  const CT = loadEngine(3);
  const opts = { p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], ...levelOpts(CT, 'club') };
  let saved = null;
  const g = CT.createGame({ ...opts, onEvent: (t) => {
    if (t === 'point' && !saved && g.match.games[0] + g.match.games[1] >= 3 && g.match.points[0] + g.match.points[1] === 1) saved = JSON.stringify(CT.saveGameState(g));
  } });
  for (let i = 0; i < 60 * 60 * 20 && !saved; i++) CT.updateGame(g, 1 / 60);
  assert.ok(saved, 'got to a save point');
  // the original carries on to its next serve, which is where the resumed one starts
  while (g.phase !== 'preServe') CT.updateGame(g, 1 / 60);
  const r = CT.createGame({ ...opts, resume: JSON.parse(saved) });
  assert.deepEqual(plain(r.match), plain(g.match));
  assert.equal(r.server, g.server);
  assert.equal(r.phase, 'preServe');
  assert.deepEqual(plain(r.players.map((p) => [p.stamina, p.cap, p.x, p.y])), plain(g.players.map((p) => [p.stamina, p.cap, p.x, p.y])));
  assert.deepEqual(plain(r.scout), plain(g.scout));
  // the hard spend (cap) stays after running on: it comes from the metres run
  assert.deepEqual(r.players.map((p) => p.run), g.players.map((p) => p.run), 'metres run restored');
  assert.ok(g.players.some((p) => p.cap < 100), 'the save had some hard spend to keep');
  for (let k = 0; k < 2; k++) while (r.phase !== 'rally' || !r.players.some((p) => p.moving)) CT.updateGame(r, 1 / 60);
  r.players.forEach((p, i) => assert.ok(p.cap <= g.players[i].cap + 1e-9, 'hard spend not undone by the first step'));
  for (let i = 0; i < 60 * 60 * 30 && !r.match.over; i++) CT.updateGame(r, 1 / 60);
  assert.ok(r.match.over, 'the resumed set finished');
});

test('a CPU that came to the net reads each ball afresh afterwards: its net spot lasts one shot', () => {
  const CT = loadEngine(11);
  let rushes = 0, stale = 0;
  const g = CT.createGame({ p0: 'philosopher', p1: 'philosopher', control: ['cpu', 'cpu'], ...levelOpts(CT, 'club'), onEvent: (t, d) => {
    if (t !== 'hit') return;
    const p = g.players[d.side];
    if (p.atNet && -p.fwd * p.y > 6) rushes++;
    if (p.netSpot) stale++;
  } });
  for (let i = 0; i < 60 * 60 * 30 && !g.match.over; i++) CT.updateGame(g, 1 / 60);
  assert.ok(rushes > 3, 'the CPU did come in');
  assert.equal(stale, 0, 'and never kept running back to the same spot');
});

test('a CPU coming in keeps coming after a first volley from mid-court, and covers the side its volley went to', () => {
  const CT = loadEngine(3);
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'cpu'], ...levelOpts(CT, 'pro') });
  const c = g.players[1];
  g.phase = 'rally';
  // a volley from 8.5 m off the net, struck towards the opponent's right sideline
  c.x = 0; c.y = -c.fwd * 8.5; c.atNet = true;
  const shot = (x) => {
    g.ball = Object.assign(CT.makeBall(), { active: true, inFlight: true, bounces: 0, lastHitter: 1 });
    g.predLand = { x, y: c.fwd * 9 };
    CT._cpuRecover(g, c);
    return { x: c.tx, fromNet: -c.fwd * c.ty };
  };
  const wide = shot(3.5), middle = shot(0), other = shot(-3.5);
  assert.ok(wide.fromNet < 4, `heads in to the net, not back to the baseline: ${wide.fromNet}`);
  assert.ok(c.atNet, 'still at the net');
  assert.ok(wide.x > 1 && Math.abs(middle.x) < 0.1 && other.x < -1, `shades to the side the ball went: ${wide.x} ${middle.x} ${other.x}`);
  // lobbed right back to the baseline, it stays there
  c.y = -c.fwd * 11.5;
  const back = shot(1);
  assert.ok(!c.atNet && back.fromNet > 10, `back at the baseline: ${back.fromNet}`);
});

test('only a sound saved match is offered to resume: a broken, finished or made-up one is refused', () => {
  const CT = loadEngine(3);
  const opts = { p0: 'octopus', p1: 'philosopher', control: ['human', 'cpu'], ...levelOpts(CT, 'club') };
  const g = CT.createGame({ ...opts, control: ['cpu', 'cpu'] });
  for (let i = 0; i < 60 * 60 * 20 && g.match.games[0] + g.match.games[1] < 2; i++) CT.updateGame(g, 1 / 60);
  const good = () => JSON.parse(JSON.stringify({ p0: 'octopus', p1: 'philosopher', level: 'club', game: CT.saveGameState(g), tracker: null }));
  assert.equal(CT.validSave(good()), true, 'a real save');
  // one from before serves were scouted still resumes, and plays
  const old = good();
  old.game.scout.forEach((sc) => delete sc.serve);
  assert.equal(CT.validSave(old), true, 'an older save');
  const r = CT.createGame({ ...opts, control: ['cpu', 'cpu'], resume: old.game });
  for (let i = 0; i < 60 * 60 * 60 && !r.match.over; i++) CT.updateGame(r, 1 / 60);
  assert.ok(r.match.over, 'the older save played to the end');
  // one from before the metres run were kept takes them from the hard spend
  const noRun = good();
  noRun.game.stamina = noRun.game.stamina.map(([st, cap]) => [st, cap]);
  assert.equal(CT.validSave(noRun), true, 'a save without the metres run');
  const nr = CT.createGame({ ...opts, control: ['cpu', 'cpu'], resume: noRun.game });
  nr.players.forEach((p, i) => assert.ok(Math.abs(Math.max(45, 100 - p.run * p.ch.capDrain) - g.players[i].cap) < 1e-9, 'run taken from the cap'));
  const bad = {
    'nothing': () => null,
    'not an object': () => 'saved',
    'no game': (s) => { delete s.game; },
    'unknown player': (s) => { s.p0 = 'robot'; },
    'a player named after a built-in': (s) => { s.p1 = 'constructor'; },
    'unknown level': (s) => { s.level = 'toString'; },
    'finished match': (s) => { s.game.match.over = true; },
    'no match': (s) => { s.game.match = null; },
    'games not a pair': (s) => { s.game.match.games = [3]; },
    'impossible games': (s) => { s.game.match.games = [40, 0]; },
    'points not numbers': (s) => { s.game.match.points = ['1', 0]; },
    'negative points': (s) => { s.game.match.points = [-1, 0]; },
    'no server': (s) => { s.game.match.server = 2; },
    'no log': (s) => { delete s.game.match.log; },
    'stamina missing': (s) => { delete s.game.stamina; },
    'stamina one-sided': (s) => { s.game.stamina = [[50, 100]]; },
    'stamina not a number': (s) => { s.game.stamina[1] = [null, 100]; },
    'stamina out of range': (s) => { s.game.stamina[0] = [900, 100]; },
    'metres run negative': (s) => { s.game.stamina[0][2] = -5; },
    'metres run not a number': (s) => { s.game.stamina[0][2] = 'far'; },
    'stamina too long': (s) => { s.game.stamina[0].push(1); },
    'scouting missing': (s) => { delete s.game.scout; },
    'scouting broken': (s) => { s.game.scout[1].bh = null; },
    'games counter broken': (s) => { s.game.lastGames = 'two'; },
  };
  for (const [name, breakIt] of Object.entries(bad)) {
    const s = good(), out = breakIt(s);
    assert.equal(CT.validSave(out === undefined ? s : out), false, name);
  }
});

test('the achievement tracker picks up a resumed match where it left off', () => {
  const CT = loadEngine();
  // a love game of aces, interrupted after the third ace: still a tetra ace
  const m = CT.createMatch(0);
  const point = (t) => { const server = CT.currentServer(m); const result = CT.awardPoint(m, 0);
    return t.point({ winner: 0, text: 'Ace', result, server, shots: 1, tiebreak: false, games: m.games.slice() }); };
  let t = CT.createAchievementTracker(0, 'pro');
  for (let i = 0; i < 3; i++) point(t);
  t = CT.createAchievementTracker(0, 'pro', JSON.parse(JSON.stringify(t.state())));
  const earned = point(t).earned;
  assert.ok(earned.includes('tetraAce') && earned.includes('loveGame'), plain(earned).join());
});

test('the levels get harder: the same player wins more games on Chill than on Pro', () => {
  const games = {};
  for (const level of ['chill', 'pro']) {
    const CT = loadEngine(11);
    const r = playSet(CT, { p0: 'octopus', p1: 'philosopher', control: ['bot', 'cpu'], skill: 0.7, extra: levelOpts(CT, level) });
    games[level] = r.games[0] - r.games[1];
  }
  assert.ok(games.chill > games.pro, JSON.stringify(games));
  assert.ok(games.chill > 0, 'an average player beats Chill');
});

test('moonballing every ball does not beat Pro: it punishes high deep balls with pace inside the lines', () => {
  const CT = loadEngine(100);
  const r = playSet(CT, { p0: 'philosopher', p1: 'octopus', control: ['bot', 'cpu'], skill: 0.7, style: 'moonball', extra: levelOpts(CT, 'pro') });
  assert.ok(r.games[1] > r.games[0], JSON.stringify(r.games));
});

test('feeding Pro soft balls does not beat it: it does not miss easy balls, so a pusher or a short-ball player loses', () => {
  for (const style of ['push', 'short']) {
    const CT = loadEngine(100);
    const r = playSet(CT, { p0: 'philosopher', p1: 'octopus', control: ['bot', 'cpu'], skill: 0.4, style, extra: levelOpts(CT, 'pro') });
    assert.ok(r.games[1] > r.games[0], style + ' ' + JSON.stringify(r.games));
  }
});

// (points over a few sets: one set of each came down to luck)
test('pushing every ball back down the middle is no better than mixing it up against Club', () => {
  const share = {};
  for (const style of ['varied', 'push']) {
    let won = 0, all = 0;
    for (let i = 0; i < 3; i++) {
      const CT = loadEngine(101 + i);
      const r = playSet(CT, { p0: 'octopus', p1: 'philosopher', control: ['bot', 'cpu'], skill: 0.7, style: style === 'push' ? style : undefined, extra: levelOpts(CT, 'club') });
      for (const k in r.stats.endings) { all += r.stats.endings[k]; if (k.split(':')[1] === '0') won += r.stats.endings[k]; }
    }
    share[style] = won / all;
  }
  assert.ok(share.push <= share.varied, JSON.stringify(share));
});

// (points, not games: over six sets the games won swing too much to tell a
// real imbalance from a run of close games)
test('the two characters are a fair match as CPU opponents: each wins a fair share of the points at Club and Pro', () => {
  for (const level of ['club', 'pro']) {
    const points = { octopus: 0, philosopher: 0 };
    // (12 sets: over 6, one unlucky draw of seeds swings the share by 5 points)
    for (let i = 0; i < 12; i++) {
      const CT = loadEngine(300 + i);
      const chars = i % 2 ? ['octopus', 'philosopher'] : ['philosopher', 'octopus'];
      const r = playSet(CT, { p0: chars[0], p1: chars[1], control: ['cpu', 'cpu'], extra: levelOpts(CT, level) });
      for (const k in r.stats.endings) points[chars[+k.split(':')[1]]] += r.stats.endings[k];
    }
    const share = points.octopus / (points.octopus + points.philosopher);
    // (Club Octopus is allowed behind: with tiredness costing half the speed
    // and pace it did (1.18.4) on top of Philosopher's stepped-in drop shots
    // (1.18.3), he wins ~38% of the points at Club, while Pro is even.
    // Rahul, 2026-12-31, chose to merge it like that.)
    const lo = level === 'club' ? 0.33 : 0.4;
    assert.ok(share > lo && share < 0.6, level + ' ' + JSON.stringify(points));
  }
});

// ---------------- tutorial ----------------
function drill(CT, d, play) {
  const ends = [];
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'feeder'], autoMove: [true, false], timeScale: 0.75,
    drill: { reps: 0, ...d }, onEvent: (t, e) => { if (t === 'drill') ends.push(e); } });
  const bot = play && makeBot(CT, g, 0, 0, () => 0.5);
  for (let i = 0; i < 60 * 30 && ends.length < 4; i++) { if (bot) bot(); CT.updateGame(g, 1 / 60); }
  return { g, ends };
}

test('the ball machine feeds the player and a good swipe counts as in', () => {
  const CT = loadEngine();
  for (const wing of ['fh', 'bh']) {
    const { ends } = drill(CT, { wing }, true);
    assert.equal(ends.length, 4);
    assert.ok(ends.every((e) => e.ok === true && e.text === 'In' && e.y > 0), JSON.stringify(ends));
    assert.ok(ends.every((e) => e.shot && e.shot.side === 0));
  }
});

test('the machine never returns a ball, and missing it is a failed rep', () => {
  const CT = loadEngine();
  const { g, ends } = drill(CT, { wing: 'fh' }, false);
  assert.ok(ends.length >= 2);
  assert.ok(ends.every((e) => e.ok === false && e.text === 'Missed'));
  assert.equal(g.match.games[0] + g.match.games[1], 0, 'the score never moves');
});

test('a fed ball missed out of reach says so, so the tutorial shows no swipe for it', () => {
  // (automove off and the player kept far from the forehand feed)
  const CT = loadEngine();
  const ends = [];
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'feeder'], autoMove: [false, false], timeScale: 0.75,
    drill: { reps: 0, wing: 'fh' }, onEvent: (t, e) => { if (t === 'drill') ends.push(e); } });
  for (let i = 0; i < 60 * 30 && ends.length < 2; i++) { g.players[0].x = g.players[0].tx = -7; CT.updateGame(g, 1 / 60); }
  assert.ok(ends.length >= 2 && ends.every((e) => e.text === 'Missed' && e.outOfReach === true), JSON.stringify(ends));
  // one in reach that went by is a miss like any other
  const near = drill(CT, { wing: 'fh' }, false).ends;
  assert.ok(near.every((e) => e.text === 'Missed' && e.outOfReach === false), JSON.stringify(near));
});

test('volley and smash drills: the player at the net hits the ball out of the air', () => {
  const CT = loadEngine();
  for (const [feed, kinds] of [['volley', ['volley', 'powerVolley']], ['smash', ['overhead']]]) {
    const { ends } = drill(CT, { feed, wing: 'fh' }, true);
    assert.equal(ends.length, 4);
    assert.ok(ends.every((e) => e.ok === true && e.shot && kinds.includes(e.shot.kind)), feed + ' ' + JSON.stringify(ends));
  }
});

test('jump drill: a hard swipe at the high feed is a jumping shot, a softer one a drive, for both characters', () => {
  for (const p0 of ['octopus', 'philosopher']) {
    for (const vary of [false, true]) {
      const CT = loadEngine();
      const wing = CT.CHARACTERS[p0].jump, ends = [];
      const g = CT.createGame({ p0, p1: p0 === 'octopus' ? 'philosopher' : 'octopus', control: ['human', 'feeder'], autoMove: [true, false],
        timeScale: 0.82, drill: { reps: 0, wing, feed: 'jump', vary }, onEvent: (t, e) => { if (t === 'drill') ends.push(e); } });
      const bot = makeBot(CT, g, 0, 0, () => 0.5, 'power');
      for (let i = 0; i < 60 * 60 && ends.length < 6; i++) { bot(); CT.updateGame(g, 1 / 60); }
      assert.equal(ends.length, 6);
      assert.ok(ends.every((e) => e.ok === true && e.shot.kind === 'jump' && e.shot.wing === wing), p0 + ' ' + vary + ' ' + JSON.stringify(ends.map((e) => e.shot && e.shot.kind)));
    }
    // (a half-pace swipe at the same ball stays on the ground)
    const CT = loadEngine();
    const play = CT.requestSwipe;
    CT.requestSwipe = (g, side, input, err) => play(g, side, { ...input, pace: 0.5 }, err);
    const { ends } = drill(CT, { feed: 'jump', wing: CT.CHARACTERS[p0].jump }, true);
    assert.ok(ends.length === 4 && ends.every((e) => e.ok && e.shot.kind !== 'jump'), p0 + ' soft ' + JSON.stringify(ends.map((e) => e.shot && e.shot.kind)));
  }
});

test('a downward swipe on a lob is still a smash, not a slice', () => {
  for (const spinDir of [1, -1]) {
    const CT = loadEngine();
    const play = CT.requestSwipe;
    CT.requestSwipe = (g, side, input, err) => play(g, side, { ...input, spinDir }, err);
    const { ends } = drill(CT, { feed: 'smash', wing: 'fh' }, true);
    assert.equal(ends.length, 4);
    assert.ok(ends.every((e) => e.ok === true && e.shot.kind === 'overhead' && e.shot.spin !== 'Slice'), spinDir + ' ' + JSON.stringify(ends));
  }
});

test('a smash swiped down aims the way it was swiped, a slice is mirrored', () => {
  // what handleSwipe sends for a swipe up-right, and for one down-right
  const up = { aim: 0.4, landX: undefined, spinDir: 1 };
  const down = { aim: -0.4, landX: undefined, spinDir: -1, smash: { aim: 0.4, landX: undefined } };
  const xs = (d, input) => {
    const CT = loadEngine();
    const play = CT.requestSwipe;
    CT.requestSwipe = (g, side, inp, err) => play(g, side, { ...inp, ...input }, err);
    const { ends } = drill(CT, d, true);
    assert.equal(ends.length, 4);
    return ends.map((e) => e.x);
  };
  const smashUp = xs({ feed: 'smash', wing: 'fh' }, up), smashDown = xs({ feed: 'smash', wing: 'fh' }, down);
  assert.ok(smashUp.every((x) => x > 1), JSON.stringify(smashUp));
  assert.ok(smashDown.every((x) => x > 1), 'down-right smash goes right ' + JSON.stringify(smashDown));
  // the same swipe on a groundstroke is a slice, mirrored: it goes left
  const slice = xs({ wing: 'fh' }, down);
  assert.ok(slice.every((x) => x < -1), 'down-right slice goes left ' + JSON.stringify(slice));
});

test('in first person a smash is aimed from the way you look, not from the middle of the court', () => {
  const CT = loadEngine();
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.05, `${msg}: ${a} vs ${b}`);
  // facing straight down the middle it's the old mapping
  near(CT.viewAim({ x: 0, y: -7.5, yaw: 0 }, 1, 0), 0, 'straight from the middle');
  near(CT.viewAim({ x: 0, y: -7.5, yaw: 0 }, 1, 0.6), 3.665, 'full right');
  // standing out wide, straight goes straight on, not back to the middle
  near(CT.viewAim({ x: -3, y: -7.5, yaw: 0 }, 1, 0), -3, 'straight from the left');
  // head turned right towards the ball: straight goes where the screen faces
  const ahead = Math.tan(0.2) * (CT.COURT.HL - 2 + 7.5);
  near(CT.viewAim({ x: 0, y: -7.5, yaw: 0.2 }, 1, 0), ahead, 'turned right');
  assert.ok(CT.viewAim({ x: 0, y: -7.5, yaw: 0.2 }, 1, -0.3) < ahead - 1, 'swiped left of that goes left of it');
  // from the far end (yaw near pi), the hitter's right is -x
  near(CT.viewAim({ x: 1, y: 7.5, yaw: Math.PI }, -1, 0), 1, 'far end straight');
  assert.ok(CT.viewAim({ x: 0, y: 7.5, yaw: Math.PI }, -1, 0.4) < -1, 'far end swiped right');
  // looking back over your shoulder: no answer
  assert.equal(CT.viewAim({ x: 0, y: -7.5, yaw: Math.PI }, 1, 0), undefined);
});

test('tutorial automove takes the lesson ball on the lesson wing, for both characters', () => {
  for (const p0 of ['octopus', 'philosopher']) {
    for (const d of [{ wing: 'fh' }, { wing: 'bh' }, { feed: 'volley', wing: 'fh' }]) {
      const CT = loadEngine();
      const ends = [];
      const g = CT.createGame({ p0, p1: p0 === 'octopus' ? 'philosopher' : 'octopus', control: ['human', 'feeder'], autoMove: [true, false],
        timeScale: 0.75, drill: { reps: 0, ...d }, onEvent: (t, e) => { if (t === 'drill') ends.push(e); } });
      const bot = makeBot(CT, g, 0, 0, () => 0.5);
      for (let i = 0; i < 60 * 30 && ends.length < 4; i++) { bot(); CT.updateGame(g, 1 / 60); }
      assert.equal(ends.length, 4);
      assert.ok(ends.every((e) => e.shot && e.shot.wing === d.wing), p0 + ' ' + JSON.stringify(d) + ' ' + ends.map((e) => e.shot && e.shot.wing));
    }
  }
});

test('serve drill: the player always serves, alternating courts', () => {
  const CT = loadEngine();
  const { ends } = drill(CT, { serve: true }, true);
  assert.equal(ends.length, 4);
  assert.ok(ends.every((e) => e.ok !== undefined));
  const sides = ends.filter((e) => e.ok).map((e) => Math.sign(e.x));
  assert.ok(sides.length >= 2);
  assert.ok(sides.includes(1) && sides.includes(-1), 'both service boxes');
});

test('practice with both wings alternates forehand and backhand feeds', () => {
  const CT = loadEngine();
  const { ends } = drill(CT, { wing: 'mix' }, true);
  assert.equal(ends.length, 4);
  assert.deepEqual(ends.map((e) => e.shot && e.shot.wing), ['fh', 'bh', 'fh', 'bh']);
});

test('practice feeds vary in pace and placement, and always land in', () => {
  const CT = loadEngine(7);
  const ends = [], bounces = [], kmh = [];
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'feeder'], autoMove: [true, false], timeScale: 0.75,
    drill: { reps: 0, wing: 'fh', vary: true }, onEvent: (t, e) => {
      if (t === 'drill') ends.push(e);
      if (t === 'hit' && e.side === 1) kmh.push(e.kmh);
      if (t === 'bounce' && e.y < 0 && g && g.ball.lastHitter === 1) bounces.push(e);
    } });
  const bot = makeBot(CT, g, 0, 0, () => 0.7);
  for (let i = 0; i < 60 * 200 && ends.length < 20; i++) { bot(); CT.updateGame(g, 1 / 60); }
  assert.equal(ends.length, 20);
  assert.ok(ends.every((e) => e.ok !== null), 'every feed lands in');
  assert.ok(ends.filter((e) => e.ok).length >= 16, JSON.stringify(ends.map((e) => e.text)));
  const spread = (v) => Math.max(...v) - Math.min(...v);
  assert.ok(spread(kmh) >= 15, 'pace varies ' + kmh);
  assert.ok(spread(bounces.map((b) => b.x)) >= 1.5 && spread(bounces.map((b) => b.y)) >= 2, 'placement varies');
});

test('return drill: the machine serves into both boxes and a good return counts as in', () => {
  const CT = loadEngine();
  const ends = [];
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'feeder'], autoMove: [true, false], timeScale: 0.75,
    drill: { reps: 0, feed: 'return' }, onEvent: (t, e) => { if (t === 'drill') ends.push(e); } });
  // (a bot that returns down the middle: the serves are real ones, often out wide)
  const bot = makeBot(CT, g, 0, 0, () => 0.7);
  const boxes = new Set();
  for (let i = 0; i < 60 * 40 && ends.length < 4; i++) { bot(); CT.updateGame(g, 1 / 60); if (g.serveBox) boxes.add(g.serveBox.sign); }
  assert.equal(ends.length, 4);
  assert.equal(boxes.size, 2, 'both service boxes');
  // its own faults don't count either way, so every rep that counts is the player's return
  assert.ok(ends.filter((e) => e.ok !== null).length >= 3, JSON.stringify(ends));
  assert.ok(ends.filter((e) => e.ok).every((e) => e.y > 0 && e.shot && e.shot.side === 0), JSON.stringify(ends));
  assert.ok(ends.filter((e) => e.ok).length >= 2, JSON.stringify(ends));
  assert.equal(g.match.games[0] + g.match.games[1], 0, 'the score never moves');
  // missing the serve is a failed rep
  const miss = drill(loadEngine(), { feed: 'return' }, false).ends;
  assert.ok(miss.length >= 2 && miss.every((e) => e.ok === false || e.ok === null), JSON.stringify(miss));
});

// ---------------- online ----------------
test('a snapshot carries the match to the guest', () => {
  const CT = loadEngine(5);
  const host = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'] });
  for (let i = 0; i < 60 * 8; i++) CT.updateGame(host, 1 / 60);
  const guest = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['remote', 'human'], remote: true });
  CT.applySnapshot(guest, JSON.parse(JSON.stringify(CT.snapshot(host))));
  assert.equal(guest.phase, host.phase);
  assert.deepEqual(plain(guest.match.games), plain(host.match.games));
  assert.deepEqual(plain(guest.ball.pos), plain(host.ball.pos));
  assert.equal(guest.players[1].x, host.players[1].x);
});

// ---------------- bounce ----------------
// One bounce of a ball arriving at `speed` m/s, `deg` below horizontal.
function bounceOf(CT, speed, deg, spin) {
  const a = (deg * Math.PI) / 180;
  const b = Object.assign(CT.makeBall(), { vel: { x: 0, y: speed * Math.cos(a), z: -speed * Math.sin(a) }, spin });
  CT.bounce(b);
  return { keep: b.vel.y / (speed * Math.cos(a)), rest: b.vel.z / (speed * Math.sin(a)), spin: b.spin };
}

test('a flat ball bounces like a medium hard court (ITF test: 30 m/s at 16 degrees)', () => {
  const CT = loadEngine();
  const r = bounceOf(CT, 30, 16, 0);
  assert.ok(r.rest > 0.78 && r.rest < 0.86, `vertical restitution ${r.rest}`);
  assert.ok(r.keep > 0.62 && r.keep < 0.75, `keeps ${r.keep} of its pace`);
});

test('spin changes how much pace a bounce keeps, not how high it rebounds', () => {
  const CT = loadEngine();
  for (const [speed, deg] of [[25, 12], [18, 20], [9, 40]]) {
    const top = bounceOf(CT, speed, deg, 0.8), flat = bounceOf(CT, speed, deg, 0), slice = bounceOf(CT, speed, deg, -0.5);
    // (a fast, shallow ball slides right through, so slice and flat match there)
    assert.ok(top.keep > flat.keep && flat.keep >= slice.keep && top.keep > slice.keep, `${speed} m/s at ${deg}: ${top.keep} ${flat.keep} ${slice.keep}`);
    assert.equal(top.rest.toFixed(6), slice.rest.toFixed(6));
  }
});

test('a steep slice checks, a steep topspin ball kicks on, and both leave with topspin', () => {
  const CT = loadEngine();
  const slice = bounceOf(CT, 9, 40, -0.55), top = bounceOf(CT, 9, 40, 1.3);
  assert.ok(slice.keep < 0.4, `slice drop shot keeps ${slice.keep}`);
  assert.ok(top.keep > 0.95, `topspin lob keeps ${top.keep}`);
  for (const r of [slice, top, bounceOf(CT, 22, 11, -0.4)]) assert.ok(r.spin >= 0, `spin after the bounce ${r.spin}`);
});

// An online match over a link with `lag` seconds each way: the host runs the
// match and sends a snapshot every 50 ms; the guest (side 1, automove on)
// swings as the ball reaches its contact plane, the way a person on the guest
// phone would. Returns what the guest saw of each of its shots (how far the
// ball carried on past the swing, and the biggest correction a snapshot
// made), and what the host saw of them (how far the drawn ball got past the
// guest's racket, and its biggest move in one frame).
function onlineRally(CT, lag, frames) {
  const host = CT.createGame({ p0: 'octopus', p1: 'philosopher', timeScale: 1, control: ['cpu', 'remote'], autoMove: [false, true] });
  const guest = CT.createGame({ p0: 'octopus', p1: 'philosopher', timeScale: 1, control: ['remote', 'human'], remote: true, onEvent: () => {} });
  const toGuest = [], toHost = [];
  const dt = 1 / 60;
  let now = 0, swungAt = -1, swing = null, latest = null, hostHits = 0;
  const shots = [];
  const hostShots = [];
  let onHost = null, hostDrawn = null;
  host.onEvent = (type, d) => {
    if (type === 'hit' && d.side === 1) { hostHits++; if (latest) latest.hit = true; if (onHost) onHost.hitAt = now; }
    toGuest.push({ at: now + lag, ev: { type, d } });
  };
  for (let f = 0; f < frames; f++) {
    now += dt;
    const hv = hostDrawn, hPhase = host.phase;
    CT.updateGame(host, dt);
    while (toHost.length && toHost[0].at <= now) { const m = toHost.shift(); CT.requestSwipe(host, 1, m.input, m.err); }
    hostDrawn = { ...CT.viewBall(host).pos };
    // the host's drawn ball around each of the guest's shots: how far it gets
    // past the guest's racket, and its biggest move in one frame
    if (hPhase === 'rally' && host.phase === 'rally') {
      const q = hostDrawn;
      if (host.ball.lastHitter === 0) {
        if (!onHost) onHost = { past: 0, step: 0 };
        onHost.past = Math.max(onHost.past, q.y - (host.players[1].y - 0.35));
      }
      if (onHost) onHost.step = Math.max(onHost.step, Math.hypot(q.x - hv.x, q.y - hv.y, q.z - hv.z));
      if (onHost && onHost.hitAt !== undefined && now - onHost.hitAt > 0.4) { hostShots.push(onHost); onHost = null; }
    } else onHost = null;
    if (f % 3 === 0) toGuest.push({ at: now + lag, s: JSON.parse(JSON.stringify(CT.snapshot(host))) });
    CT.updateGame(guest, dt);
    while (toGuest.length && toGuest[0].at <= now) {
      const m = toGuest.shift();
      if (m.s) {
        const was = { ...guest.ball.pos };
        CT.applySnapshot(guest, m.s);
        const q = guest.ball.pos;
        if (swing) swing.jump = Math.max(swing.jump, Math.hypot(q.x - was.x, q.y - was.y, q.z - was.z));
      }
      else if (m.ev.type === 'whiff' && m.ev.d.side === 1 && CT.cancelPrediction) CT.cancelPrediction(guest);
    }
    const p = guest.players[1], b = guest.ball;
    // how far the guest's ball carries on past the swing point, towards the
    // back of their court
    if (swing) {
      swing.over = Math.max(swing.over, b.pos.y - swing.y);
      if (now - swing.t > 0.6) { shots.push(swing); swing = null; }
    }
    if (!swing && guest.phase === 'rally' && guest.lastHitT !== swungAt && b.lastHitter === 0 && p.cross && p.cross.t >= guest.lastHitT) {
      const tm = CT.swipeTiming(guest, 1);
      if (!tm || tm.whiff) continue;
      swungAt = guest.lastHitT;
      const input = { aim: 0, pace: 0.6, spinDir: 1, curve: 0, depth: 0.8 };
      if (CT.predictSwipe) CT.predictSwipe(guest, 1, input, tm.err);
      toHost.push({ at: now + lag, input, err: tm.err });
      swing = latest = { t: now, y: b.pos.y, over: 0, jump: 0, hit: false };
    }
  }
  return { shots, hostHits, hostShots };
}

test("online: the guest's shots leave its racket at once on both phones, with no jumps", () => {
  for (const lag of [0.05, 0.12, 0.2]) {
    const CT = loadEngine(7);
    const { shots, hostHits, hostShots } = onlineRally(CT, lag, 60 * 40);
    assert.ok(hostHits >= 3, `the host counted the guest's hits (${hostHits})`);
    const hit = shots.filter((s) => s.hit);
    assert.ok(hit.length >= 3);
    for (const s of hit) {
      assert.ok(s.over < 0.4, `lag ${lag}: ball carried ${s.over.toFixed(2)} m past the guest after the swing`);
      assert.ok(s.jump < 0.5, `lag ${lag}: ball jumped ${s.jump.toFixed(2)} m when the host's state arrived`);
    }
    // On the host, the ball waits at the guest's racket for their swipe and
    // then glides out, instead of flying on past them and teleporting back.
    assert.ok(hostShots.length >= 3);
    for (const s of hostShots) {
      assert.ok(s.past < 1.6, `lag ${lag}: host drew the ball ${s.past.toFixed(2)} m past the guest`);
      assert.ok(s.step < 1.2, `lag ${lag}: host's ball jumped ${s.step.toFixed(2)} m in one frame`);
    }
  }
});

// A link whose round trip is `rtt` ms (Infinity: stalled), pinged as main.js
// does. Returns the lag meter's state every 10 ms.
function lagRun(Net, m, clock, rtt, ms) {
  const states = [];
  for (const end = clock.t + ms; clock.t < end; clock.t += 10) {
    if (clock.t % Net.PING_EVERY === 0) { m.sent(clock.t); if (Number.isFinite(rtt)) clock.due.push([clock.t + rtt, clock.t]); }
    while (clock.due.length && clock.due[0][0] <= clock.t) m.answered(clock.due.shift()[1], clock.t);
    states.push({ t: clock.t, ...m.state(clock.t) });
  }
  return states;
}

test('online lag: the ping shows over 150 ms, red over 400, and pauses the match over 450 until it settles', () => {
  const Net = loadNet();
  const m = Net.createLagMeter(), clock = { t: 0, due: [] };
  const last = (st) => st[st.length - 1];
  let st = lagRun(Net, m, clock, 100, 3000);
  assert.deepEqual(plain([last(st).level, st.some((s) => s.held)]), [null, false]);
  st = lagRun(Net, m, clock, 250, 3000);
  assert.deepEqual(plain([last(st).level, st.some((s) => s.held)]), ['yellow', false]);
  st = lagRun(Net, m, clock, 420, 3000);
  assert.deepEqual(plain([last(st).level, st.some((s) => s.held)]), ['red', false]);
  // over 450: paused, as soon as a ping has been out that long
  const from = clock.t;
  st = lagRun(Net, m, clock, 600, 3000);
  const heldAt = st.find((s) => s.held).t - from;
  assert.ok(heldAt <= 500, `paused after ${heldAt} ms`);
  assert.ok(st.slice(st.indexOf(st.find((s) => s.held))).every((s) => s.held), 'and stays paused');
  // back to normal: plays on once it has been 450 or under for a second
  const back = clock.t;
  st = lagRun(Net, m, clock, 100, 4000);
  const calm = st.find((s) => s.ms <= 450).t, free = st.find((s) => !s.held).t;
  assert.ok(free - calm >= 1000 && free - back < 2500, `calm at ${calm - back} ms, playing at ${free - back} ms`);
  assert.equal(last(st).level, null);
  // a link that stops answering pauses within half a second or so
  const stall = clock.t;
  st = lagRun(Net, m, clock, Infinity, 2000);
  assert.ok(st.find((s) => s.held).t - stall <= 1000);
});

// ---------------- line calls ----------------
test('line margin: how far the ball missed the line, or how much of it stayed in', () => {
  const CT = loadEngine();
  const { SW, HL, SL } = CT.COURT, R = CT.PHYS.R;
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(near(CT.lineMargin(0, HL + R + 0.04), 0.04), 'long by 4 cm');
  assert.ok(near(CT.lineMargin(-SW - R - 0.002, 3), 0.002), 'wide by 2 mm');
  assert.ok(near(CT.lineMargin(SW + R - 0.01, -5), -0.01), '1 cm of the ball on the line');
  assert.ok(CT.lineMargin(0, 5) < -1, 'mid-court is nowhere near');
  const box = { side: 1, sign: 1 };
  assert.ok(near(CT.lineMargin(2, SL + R + 0.05, box), 0.05), 'serve long by 5 cm');
  assert.ok(near(CT.lineMargin(-CT.COURT.LW / 2 - R - 0.03, 3, box), 0.03), 'serve wide of the centre line by 3 cm');
  // the margin makes the same call as the umpire
  for (const [x, y] of [[SW + R - 1e-6, 0], [SW + R + 1e-6, 0], [1, HL + R - 1e-6], [-SW - 0.02, -HL - 0.02]]) {
    assert.equal(CT.lineMargin(x, y) <= 0, CT.inSingles(x, y));
  }
  for (const [x, y] of [[-CT.COURT.LW / 2 - R + 1e-6, 3], [-CT.COURT.LW / 2 - R - 1e-6, 3], [SW, SL + R - 1e-6], [2, SL + R + 1e-6]]) {
    assert.equal(CT.lineMargin(x, y, box) <= 0, CT.inServiceBox(x, y, box));
  }
});

test('every first bounce over the net comes with a line call', () => {
  const CT = loadEngine(3);
  const calls = [];
  // (at Club: two Pros can keep every ball in for two minutes)
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', ...levelOpts(CT, 'club'), control: ['cpu', 'cpu'], onEvent: (t, d) => { if (t === 'lineCall') calls.push(d.m); } });
  for (let i = 0; i < 60 * 120; i++) CT.updateGame(g, 1 / 60);
  assert.ok(calls.length > 20, `saw ${calls.length} line calls`);
  assert.ok(calls.some((m) => m > 0) && calls.some((m) => m <= 0), 'both ins and outs');
});

// ---------------- achievements and stats ----------------
// Plays `seq` through real scoring and feeds a tracker for side 0 the 'point'
// events the engine would send. seq: one entry per point, 0/1 = who won it,
// 'A' = side 0 serves an ace, 'D' = side 0 double faults.
function trackSeq(CT, seq, mode = 'pro', firstServer = 0) {
  const m = CT.createMatch(firstServer);
  const t = CT.createAchievementTracker(0, mode);
  const res = [];
  for (const p of seq) {
    const server = CT.currentServer(m);
    const w = p === 'A' ? 0 : p === 'D' ? 1 : p;
    if (p === 'A' || p === 'D') assert.equal(server, 0, 'only the server aces or double faults');
    const tiebreak = m.tiebreak;
    const result = CT.awardPoint(m, w);
    res.push(t.point({ winner: w, text: p === 'A' ? 'Ace' : p === 'D' ? 'Double fault' : 'Winner', result, server, shots: 3, tiebreak, games: m.games.slice() }));
    if (m.over) break;
  }
  return { m, res, earned: res.flatMap((r) => r.earned) };
}
const holdGames = (n) => Array(n * 4).fill(0);

test('aces: tetra and penta ace need four or five aces in the same game', () => {
  const CT = loadEngine();
  // four aces, not all in a row, in one game: ace, lost, ace, ace, lost, ace (deuce), then ad and game
  let r = trackSeq(CT, ['A', 1, 'A', 'A', 1, 'A', 0, 0]);
  assert.deepEqual(plain(r.earned.filter((id) => /ace/i.test(id))), ['ace', 'ace', 'ace', 'ace', 'tetraAce']);
  // a love game of aces is a tetra ace; five aces in one game need deuce
  r = trackSeq(CT, ['A', 'A', 'A', 'A']);
  assert.ok(r.earned.includes('tetraAce') && r.earned.includes('loveGame'));
  r = trackSeq(CT, [1, 1, 1, 'A', 'A', 'A', 'A', 'A']);
  assert.ok(r.earned.includes('pentaAce') && r.earned.includes('tetraAce'));
  // aces split across two service games don't add up
  r = trackSeq(CT, ['A', 'A', 'A', 0, 1, 1, 1, 1, 'A', 'A', 0, 0]);
  assert.ok(!r.earned.includes('tetraAce'));
});

test('game achievements: game on, love game and breaker', () => {
  const CT = loadEngine();
  const r = trackSeq(CT, [0, 1, 0, 0, 0, /* receiving: */ 0, 0, 0, 0]);
  assert.deepEqual(plain(r.res[4].earned), ['game']);
  assert.deepEqual(plain(r.res[8].earned), ['game', 'loveGame', 'break']);
});

test('match achievements: a golden 6-0 set on Pro earns the lot, and only Pro counts for the Pro ones', () => {
  const CT = loadEngine();
  const pro = trackSeq(CT, holdGames(6)).earned;
  for (const id of ['match', 'proChampion', 'bagel', 'noLove', 'goldenSet']) assert.ok(pro.includes(id), id);
  assert.ok(!pro.includes('goldenTb') && !pro.includes('goldenMatch'));
  assert.ok(!pro.includes('breadstick') && !pro.includes('tiebreak') && !pro.includes('comeback'));
  const club = trackSeq(CT, holdGames(6), 'club').earned;
  assert.ok(club.includes('match') && club.includes('noLove'));
  for (const a of CT.ACHIEVEMENTS.filter((x) => x.pro)) assert.ok(!club.includes(a.id), a.id);
  const online = trackSeq(CT, holdGames(6), 'online').earned;
  assert.ok(!online.includes('bagel'));
});

test('match achievements: breadstick, comeback, tiebreak, and no love is lost to a love game', () => {
  const CT = loadEngine();
  // lose a game to love, then win six: 6-1 breadstick, but not no love
  let r = trackSeq(CT, [1, 1, 1, 1, ...holdGames(6)]);
  assert.deepEqual(plain(r.m.games), [6, 1]);
  assert.ok(r.earned.includes('breadstick') && !r.earned.includes('noLove') && !r.earned.includes('goldenSet'));
  // 0-3 down, then win six in a row
  r = trackSeq(CT, [...Array(12).fill(1), ...holdGames(6)]);
  assert.deepEqual(plain(r.m.games), [6, 3]);
  assert.ok(r.earned.includes('comeback'));
  // trade games to 6-6, then take the tiebreak 7-0
  const trade = []; for (let i = 0; i < 6; i++) trade.push(0, 0, 0, 0, 1, 1, 1, 1);
  r = trackSeq(CT, [...trade, ...Array(7).fill(0)]);
  assert.deepEqual(plain(r.m.games), [7, 6]);
  assert.ok(r.earned.includes('tiebreak'));
  // losing a set earns no match achievements
  r = trackSeq(CT, Array(24).fill(1));
  assert.equal(r.m.winner, 1);
  assert.deepEqual(plain(r.earned), []);
});

test('achievements and stats are saved: counts, firsts, streaks and bests per level', () => {
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const CT = loadEngine(1, { localStorage });
  const rec = CT.loadAchievements();
  const t = CT.createAchievementTracker(0, 'club');
  assert.deepEqual(plain(CT.recordAchievements(rec, t.hit({ side: 0, kind: 'serve', kmh: 181 }), 'club')), []);
  const ace = { winner: 0, text: 'Ace', result: 'point', server: 0, shots: 1, tiebreak: false, games: [0, 0] };
  assert.deepEqual(plain(CT.recordAchievements(rec, t.point(ace), 'club')), ['ace'], 'first ace is new');
  assert.deepEqual(plain(CT.recordAchievements(rec, t.point(ace), 'club')), [], 'second is not');
  CT.recordAchievements(rec, { earned: ['match'], stats: { games: 6 }, best: { longestRally: 24 }, over: { won: true } }, 'club');
  CT.recordAchievements(rec, { earned: [], stats: {}, best: { longestRally: 9 }, over: { won: true } }, 'pro');
  CT.recordAchievements(rec, { earned: [], stats: {}, best: {}, over: { won: false } }, 'club');
  const again = CT.loadAchievements();
  assert.equal(again.earned.ace.n, 2);
  assert.equal(again.earned.match.n, 1);
  const all = CT.achievementStats(again, 'all'), club = CT.achievementStats(again, 'club');
  assert.deepEqual([all.played, all.won, all.streak, all.bestStreak, all.aces, all.fastestServe, all.longestRally], [3, 2, 0, 2, 2, 181, 24]);
  assert.deepEqual([club.played, club.won, club.bestStreak, club.games, club.longestRally], [2, 1, 1, 6, 24]);
  assert.equal(CT.achievementStats(again, 'online').played, 0);
});

test('the saved record is only written when something changed', () => {
  let writes = 0;
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { writes++; store[k] = String(v); } };
  const CT = loadEngine(1, { localStorage });
  const rec = CT.loadAchievements();
  const t = CT.createAchievementTracker(0, 'club');
  // the opponent's shots and our groundstrokes change nothing
  CT.recordAchievements(rec, t.hit({ side: 1, kind: 'ground', kmh: 90 }), 'club');
  CT.recordAchievements(rec, t.hit({ side: 0, kind: 'ground', kmh: 95 }), 'club');
  assert.equal(writes, 0);
  CT.recordAchievements(rec, { earned: [], stats: {}, best: { longestRally: 5 } }, 'club');
  assert.equal(writes, 1, 'a new best is saved');
  CT.recordAchievements(rec, { earned: [], stats: {}, best: { longestRally: 4 } }, 'club');
  assert.equal(writes, 1, 'a shorter rally is not');
});

test('in a real set the tracker counts the points, games and aces the engine scored', () => {
  const CT = loadEngine(11);
  const t = CT.createAchievementTracker(0, 'club');
  const tot = { points: 0, games: 0, aces: 0 };
  let won = 0, aces = 0, over = null;
  const g = CT.createGame({ p0: 'philosopher', p1: 'octopus', control: ['cpu', 'cpu'], ...levelOpts(CT, 'club'), onEvent: (type, d) => {
    if (type === 'point') {
      const res = t.point(d);
      for (const k in res.stats) tot[k] += res.stats[k];
      if (d.winner === 0) won++;
      if (d.winner === 0 && d.text === 'Ace') aces++;
      if (res.over) over = res.over;
    }
  } });
  for (let i = 0; i < 3600 * 60 && g.phase !== 'matchOver'; i++) CT.updateGame(g, 1 / 60);
  assert.equal(g.phase, 'matchOver');
  assert.equal(tot.points, won);
  assert.equal(tot.games, g.match.games[0]);
  assert.equal(tot.aces, aces);
  assert.equal(over.won, g.match.winner === 0);
  assert.deepEqual(plain(over.games), plain(g.match.games));
  assert.deepEqual([over.totals.points, over.totals.aces], [won, aces]);
  assert.equal(over.totals.points, tot.points, 'the match totals match the running stats');
});

test('rocket serve: a perfect full-pace serve reaches 200 km/h, a tired or soft one does not', () => {
  // serve once and play until it's returned or the point ends; what did the serve earn?
  const serve = (pace, stamina) => {
    const CT = loadEngine(3);
    const t = CT.createAchievementTracker(0, 'club');
    const got = { earned: [], fastestServe: 0 };
    let done = false;
    const add = (res) => { got.earned.push(...res.earned); got.fastestServe = Math.max(got.fastestServe, res.best.fastestServe || 0); };
    const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'cpu'], ...levelOpts(CT, 'club'),
      onEvent: (type, d) => {
        if (done || (type !== 'hit' && type !== 'point')) return;
        add(t[type](d));
        done = type === 'point' || d.side === 1;
      } });
    g.players[0].stamina = stamina;
    for (let i = 0; i < 1200 && !done; i++) {
      if (g.phase === 'preServe' && g.phaseWall > 0.5) CT.requestToss(g, 0);
      if (g.phase === 'toss' && g.peakT !== null && g.time >= g.peakT) CT.requestSwipe(g, 0, { aim: 0, pace, over: 0, spinDir: 1, curve: 0 });
      CT.updateGame(g, 1 / 60);
    }
    return got;
  };
  const big = serve(1, 100);
  assert.ok(big.fastestServe >= 200, `${big.fastestServe} km/h`);
  assert.deepEqual(plain(big.earned), ['rocket']);
  assert.deepEqual(plain(serve(0.7, 100).earned), []);
  assert.deepEqual(plain(serve(1, 40).earned), []);
});

test('rocket serve and fastest serve only count once the serve lands in', () => {
  const CT = loadEngine();
  const t = CT.createAchievementTracker(0, 'club');
  const serve = (kmh) => t.hit({ side: 0, kind: 'serve', kmh });
  const point = (winner, text) => t.point({ winner, text, result: 'point', server: 0, shots: 1, tiebreak: false, games: [0, 0] });
  // nothing until it's in play
  assert.deepEqual(plain(serve(210)), { earned: [], stats: {}, best: {}, over: null });
  // a double fault: neither serve counts
  serve(150);
  let r = point(1, 'Double fault');
  assert.deepEqual(plain(r.earned), []);
  assert.equal(r.best.fastestServe, undefined);
  // a big first serve that faults, then a second serve that's returned: only the second counts
  serve(212); serve(160);
  r = t.hit({ side: 1, kind: 'ground', kmh: 90 });
  assert.deepEqual(plain([r.earned, r.best]), [[], { fastestServe: 160 }]);
  // a rocket that's returned, and one that's an ace
  serve(205);
  assert.deepEqual(plain(t.hit({ side: 1, kind: 'ground', kmh: 90 }).earned), ['rocket']);
  serve(208);
  r = point(0, 'Ace');
  assert.deepEqual(plain(r.earned), ['ace', 'rocket']);
  assert.equal(r.best.fastestServe, 208);
});

test('the tentacle: a winner hit from past the sideline, playing Octopus', () => {
  const CT = loadEngine();
  const win = { winner: 0, text: 'Winner', result: 'point', server: 1, shots: 4, tiebreak: false, games: [0, 0] };
  const rally = (t, last, p = win) => {
    t.hit({ side: 1, kind: 'serve', kmh: 150 });
    t.hit({ side: 0, kind: 'ground', wing: 'fh' });
    t.hit({ side: 1, kind: 'ground', wing: 'fh' });
    t.hit({ side: 0, kind: 'ground', wing: 'bh', wide: true, ...last });
    return t.point(p).earned;
  };
  const oct = () => CT.createAchievementTracker(0, 'club', null, 'octopus');
  assert.ok(rally(oct()).includes('tentacle'));
  assert.ok(rally(oct(), { wing: 'fh' }).includes('tentacle'), 'either wing');
  assert.ok(rally(oct(), { kind: 'volley' }).includes('tentacle'), 'any rally shot');
  assert.ok(!rally(CT.createAchievementTracker(0, 'club', null, 'philosopher')).includes('tentacle'), 'Octopus only');
  assert.ok(!rally(oct(), { wide: false, stretched: true }).includes('tentacle'), 'inside the court, even at full stretch');
  assert.ok(!rally(oct(), {}, { ...win, winner: 1, text: 'Out' }).includes('tentacle'), 'not a winner');
  // the wide shot has to be the winner, not an earlier shot in the rally
  const t = oct();
  t.hit({ side: 0, kind: 'ground', wing: 'bh', wide: true });
  t.hit({ side: 1, kind: 'ground', wing: 'bh' });
  t.hit({ side: 0, kind: 'ground', wing: 'fh' });
  assert.ok(!t.point(win).earned.includes('tentacle'));
});

test('the thought: forehand, backhand, volley and smash in one rally, won with a winner, playing Philosopher', () => {
  const CT = loadEngine();
  const play = (char, shots, text = 'Winner', winner = 0) => {
    const t = CT.createAchievementTracker(0, 'club', null, char);
    t.hit({ side: 0, kind: 'serve', kmh: 170 });
    for (const [kind, wing] of shots) { t.hit({ side: 1, kind: 'ground', wing: 'fh' }); t.hit({ side: 0, kind, wing }); }
    return t.point({ winner, text, result: 'point', server: 0, shots: 9, tiebreak: false, games: [0, 0] }).earned;
  };
  const all = [['ground', 'bh'], ['power', 'fh'], ['volley', 'bh'], ['overhead', 'fh']];
  assert.ok(play('philosopher', all).includes('thought'));
  assert.ok(!play('octopus', all).includes('thought'), 'Philosopher only');
  assert.ok(!play('philosopher', all.slice(0, 3)).includes('thought'), 'no smash');
  assert.ok(!play('philosopher', [['volley', 'fh'], ['volley', 'bh'], ['overhead', 'fh'], ['ground', 'bh']]).includes('thought'), 'no forehand from the back');
  assert.ok(!play('philosopher', all, 'Out', 0).includes('thought'), 'won on their error, not a winner');
  // a new rally starts from nothing
  const t = CT.createAchievementTracker(0, 'club', null, 'philosopher');
  for (const [kind, wing] of all.slice(0, 2)) t.hit({ side: 0, kind, wing });
  t.point({ winner: 1, text: 'Winner', result: 'point', server: 0, shots: 3, tiebreak: false, games: [0, 0] });
  t.hit({ side: 0, kind: 'serve', kmh: 170 });
  for (const [kind, wing] of all.slice(2)) t.hit({ side: 0, kind, wing });
  assert.ok(!t.point({ winner: 0, text: 'Winner', result: 'point', server: 0, shots: 3, tiebreak: false, games: [0, 0] }).earned.includes('thought'));
});

test('hit events say whether the shot was stretched and whether the opponent was at the net', () => {
  const CT = loadEngine(5);
  const hits = [];
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], ...levelOpts(CT, 'pro'), onEvent: (t, d) => { if (t === 'hit') hits.push(d); } });
  for (let i = 0; i < 60 * 1800 && g.phase !== 'matchOver'; i++) CT.updateGame(g, 1 / 60);
  assert.ok(hits.every((h) => typeof h.stretched === 'boolean' && typeof h.wide === 'boolean' && typeof h.vsNet === 'boolean'));
  assert.ok(hits.some((h) => h.wide) && hits.some((h) => !h.wide));
  assert.ok(hits.some((h) => h.stretched), 'some shots are met at full stretch');
  assert.ok(hits.some((h) => h.vsNet && h.kind !== 'serve'), 'some are hit at a player at the net');
  assert.ok(hits.some((h) => !h.vsNet));
});

test('winners and unforced errors: a miss under pressure is forced, a serve is never an error', () => {
  const CT = loadEngine();
  const pt = (winner, text) => ({ winner, text, result: 'point', server: 0, shots: 3, tiebreak: false, games: [0, 0] });
  const t = CT.createAchievementTracker(0, 'club', null, 'octopus');
  const stats = (shot, p) => { t.hit({ side: 0, kind: 'serve', kmh: 160 }); t.hit({ side: 1, kind: 'ground', wing: 'fh' }); if (shot) t.hit({ side: 0, wing: 'fh', ...shot }); return plain(t.point(p).stats); };
  assert.deepEqual(stats({ kind: 'ground' }, pt(0, 'Winner')), { points: 1, winners: 1 });
  assert.deepEqual(stats({ kind: 'ground' }, pt(1, 'Out')), { unforcedErrors: 1 });
  assert.deepEqual(stats({ kind: 'volley' }, pt(1, 'Net')), { unforcedErrors: 1 });
  assert.deepEqual(stats({ kind: 'ground', stretched: true }, pt(1, 'Out')), {}, 'stretched: forced');
  assert.deepEqual(stats({ kind: 'ground', note: 'On the run' }, pt(1, 'Net')), {}, 'on the run: forced');
  // their miss isn't ours, and an ace isn't a winner
  assert.deepEqual(stats({ kind: 'ground' }, pt(0, 'Out')), { points: 1 });
  assert.deepEqual(stats(null, pt(1, 'Out')), {}, 'their shot went out... as the last hit, it is theirs');
  t.hit({ side: 0, kind: 'serve', kmh: 160 });
  assert.deepEqual(plain(t.point(pt(0, 'Ace')).stats), { points: 1, aces: 1 });
  const rec = CT.loadAchievements();
  CT.recordAchievements(rec, { earned: [], stats: { winners: 2, unforcedErrors: 1 }, best: {} }, 'club');
  assert.deepEqual([CT.achievementStats(rec, 'all').winners, CT.achievementStats(rec, 'club').unforcedErrors], [2, 1]);
});

test('a finished match goes into the match history with its own stats, and survives a resume', () => {
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const CT = loadEngine(1, { localStorage });
  const m = CT.createMatch(0);
  // side 1 is us: lose the first game, then win six in a row
  let t = CT.createAchievementTracker(1, 'club'), over = null, n = 0;
  const play = (w, text) => {
    const server = CT.currentServer(m), tiebreak = m.tiebreak, result = CT.awardPoint(m, w);
    const r = t.point({ winner: w, text, result, server, shots: 3, tiebreak, games: m.games.slice(), points: m.points.slice() });
    if (r.over) over = r.over;
    if (++n === 10) t = CT.createAchievementTracker(1, 'club', JSON.parse(JSON.stringify(t.state())));
  };
  for (let i = 0; i < 4; i++) play(0, 'Out');
  t.hit({ side: 1, kind: 'ground', wing: 'fh' });
  play(0, 'Out');                       // our rally miss: unforced
  for (let g = 0; g < 6; g++) for (let i = 0; i < 4; i++) play(1, 'Winner');
  assert.ok(over, 'the set ended');
  assert.deepEqual(plain(over.games), [6, 1]);
  assert.equal(over.tiebreak, null);
  assert.equal(over.won, true);
  assert.deepEqual([over.totals.points, over.totals.played, over.totals.winners, over.totals.unforcedErrors], [24, 29, 24, 1]);
  CT.addHistory({ at: 1, mode: 'club', me: 'octopus', opp: 'philosopher', ...over });
  CT.addHistory({ at: 2, mode: 'online', me: 'philosopher', opp: 'octopus', won: false, games: [6, 7], tiebreak: [5, 7], totals: {} });
  const h = CT.loadHistory();
  assert.deepEqual(plain(h.map((x) => x.at)), [2, 1], 'newest first');
  for (let i = 0; i < CT.HISTORY_MAX + 5; i++) CT.addHistory({ at: 10 + i, mode: 'pro', games: [0, 6], totals: {} });
  assert.equal(CT.loadHistory().length, CT.HISTORY_MAX, 'only the latest are kept');
});

test('a match point: only when winning the next point wins the match', () => {
  const CT = loadEngine();
  const m = CT.createMatch(0);
  for (let i = 0; i < 20; i++) CT.awardPoint(m, 0);   // 5-0
  win(CT, m, 0, 2);                                   // 30-0
  assert.deepEqual([CT.wouldWinMatch(m, 0), CT.wouldWinMatch(m, 1)], [false, false]);
  CT.awardPoint(m, 0);                                // 40-0
  assert.deepEqual([CT.wouldWinMatch(m, 0), CT.wouldWinMatch(m, 1)], [true, false]);
  assert.deepEqual(plain(m.points), [3, 0], 'asking changes nothing');
});

test('escape artist and painting the lines', () => {
  const CT = loadEngine();
  const t = CT.createAchievementTracker(0, 'club', null, 'octopus');
  const pt = (o) => ({ winner: 0, text: 'Winner', result: 'point', server: 1, shots: 3, tiebreak: false, games: [3, 5], matchPoint: [false, true], lineM: -0.2, ...o });
  // escape artist: saved match points only count once the match is won, and once
  const play = (pts) => { const tr = CT.createAchievementTracker(0, 'club', null, 'octopus'); return pts.flatMap((o) => tr.point(pt(o)).earned).filter((id) => id === 'saveMP'); };
  const winSet = { matchPoint: [true, false], result: 'set', games: [7, 5] };
  const loseSet = { winner: 1, matchPoint: [false, true], result: 'set', games: [5, 7] };
  assert.deepEqual(plain(play([{}])), [], 'not until the match is won');
  assert.deepEqual(plain(play([{}, {}, winSet])), ['saveMP'], 'two saved, awarded once');
  assert.deepEqual(plain(play([{}, loseSet])), [], 'saved one but lost the match');
  assert.deepEqual(plain(play([{ winner: 1, matchPoint: [false, false] }, { matchPoint: [false, false] }, winSet])), [], 'never faced one');
  assert.deepEqual(plain(play([{ winner: 1 }, winSet])), [], 'losing it is not saving it');
  // a resumed match remembers a saved match point
  const t1 = CT.createAchievementTracker(0, 'club', null, 'octopus');
  t1.point(pt());
  const t2 = CT.createAchievementTracker(0, 'club', JSON.parse(JSON.stringify(t1.state())), 'octopus');
  assert.ok(t2.point(pt(winSet)).earned.includes('saveMP'));
  const clean = { matchPoint: [false, false] };
  assert.ok(t.point(pt({ ...clean, lineM: -0.03 })).earned.includes('paint'));
  assert.ok(t.point(pt({ ...clean, lineM: -0.03, text: 'Ace', server: 0 })).earned.includes('paint'));
  assert.ok(!t.point(pt({ ...clean, lineM: -0.3 })).earned.includes('paint'), 'well inside the line');
  assert.ok(!t.point(pt({ ...clean, lineM: -0.03, winner: 1, text: 'Winner' })).earned.includes('paint'), 'their winner');
});

test('point events carry who had match point and the last bounce\'s line margin', () => {
  const CT = loadEngine(9);
  const pts = [];
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], ...levelOpts(CT, 'club'), onEvent: (t, d) => { if (t === 'point') pts.push(d); } });
  for (let i = 0; i < 60 * 3600 && g.phase !== 'matchOver'; i++) CT.updateGame(g, 1 / 60);
  const last = pts[pts.length - 1];
  assert.equal(last.result, 'match');
  assert.equal(last.matchPoint[last.winner], true, 'the last point was a match point for the winner');
  assert.ok(pts.every((d) => d.matchPoint.length === 2));
  assert.ok(pts.filter((d) => d.text === 'Winner').every((d) => d.lineM <= 0), 'a winner landed in');
  assert.ok(pts.filter((d) => d.text === 'Out').every((d) => d.lineM > 0));
});

test('clinical: a match won with only 24 points, whatever the score and whatever the opponent scored', () => {
  const CT = loadEngine();
  assert.ok(trackSeq(CT, holdGames(6), 'club').earned.includes('clinical'), 'a golden set is clinical too');
  const tight = []; for (let i = 0; i < 6; i++) tight.push(0, 1, 0, 1, 0, 0);   // every game 40-30
  let r = trackSeq(CT, tight, 'club');
  assert.deepEqual(plain(r.m.games), [6, 0]);
  assert.ok(r.earned.includes('clinical') && !r.earned.includes('goldenSet'));
  // one game through deuce means 25 points
  r = trackSeq(CT, [0, 1, 0, 1, 0, 1, 0, 0, ...tight.slice(6)], 'club');
  assert.deepEqual(plain(r.m.games), [6, 0]);
  assert.ok(!r.earned.includes('clinical'));
  // any score: 6-2 with both lost games lost to love is still 24
  r = trackSeq(CT, [1, 1, 1, 1, 1, 1, 1, 1, ...tight]);
  assert.deepEqual(plain(r.m.games), [6, 2]);
  assert.ok(r.earned.includes('clinical'));
  // but a point won in a lost game makes it 25
  r = trackSeq(CT, [0, 1, 1, 1, 1, ...tight]);
  assert.deepEqual(plain(r.m.games), [6, 1]);
  assert.ok(!r.earned.includes('clinical'));
});

test('parallel parking: the opponent runs past the yellow line into the parking bays', () => {
  const CT = loadEngine();
  const got = (side) => CT.createAchievementTracker(0, 'club', null, 'philosopher').parked({ side }).earned.includes('parking');
  assert.ok(got(1), 'the opponent is in the bays: it counts there and then');
  assert.ok(!got(0), 'we ran there, not them');
  const t = CT.createAchievementTracker(0, 'club', null, 'philosopher');
  const pt = { winner: 1, text: 'Winner', result: 'point', server: 0, shots: 3, tiebreak: false, games: [0, 0], parked: [false, true] };
  assert.ok(!t.point(pt).earned.includes('parking'), 'not again at the end of the point');
});

test('the engine says the moment a player runs past the yellow line', () => {
  const CT = loadEngine(3);
  const pts = [], parks = [];
  // (side 1 is a human that never swings, so only the test moves it)
  const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['cpu', 'human'], ...levelOpts(CT, 'club'), onEvent: (t, d) => { if (t === 'point') pts.push(d); if (t === 'parked') parks.push({ ...d, during: pts.length, x: g.players[d.side].x }); } });
  let deepest = 0;
  for (let i = 0; i < 60 * 3600 && g.phase !== 'matchOver'; i++) {
    CT.updateGame(g, 1 / 60);
    // send side 1 into the bays once mid-rally
    if (g.phase === 'rally' && pts.length === 3) CT.requestMove(g, 1, 7.5, g.players[1].y);
    if (g.phase === 'preServe' && g.server === 1 && g.phaseWall > 0.5) CT.requestToss(g, 1);
    deepest = Math.max(deepest, Math.abs(g.players[1].x));
  }
  assert.ok(pts.every((d) => d.parked.length === 2));
  assert.equal(pts[0].parked[1], false);
  assert.ok(pts.some((d) => d.parked[1]), `side 1 reached ${deepest.toFixed(2)} m`);
  // the moment side 1 crossed the line, once, mid-rally in the fourth point
  assert.equal(parks.length, 1);
  assert.equal(parks[0].side, 1);
  assert.equal(parks[0].during, 3);
  assert.ok(Math.abs(parks[0].x) > CT.COURT.PARK);
});

// A full-pace smash from the net, aimed deep `lx` m to the side of a CPU
// standing at the net (it passes the CPU about half as far to the side).
// Does the CPU get a racket on it?
function smashAtNetPlayer(level, lx) {
  const CT = loadEngine(3);
  let g = null;
  const hits = [];
  g = CT.createGame({ p0: 'philosopher', p1: 'octopus', control: ['human', 'cpu'], autoMove: [false, false], ...levelOpts(CT, level),
    onEvent: (t, d) => { if (g && t === 'hit') hits.push(d.side); } });
  g.phase = 'rally';
  const h = g.players[0], c = g.players[1];
  h.x = h.tx = 0; h.y = h.ty = -3;
  c.atNet = true;
  const s = CT._netCover(g, c); c.x = c.tx = s.x; c.y = c.ty = s.y;
  const b = g.ball;
  b.pos = { x: 0, y: -2.65, z: 2.8 }; b.vel = { x: 0, y: -1, z: -1 }; b.spin = 0; b.side = 0;
  b.active = true; b.inFlight = true; b.bounces = 0; b.lastHitter = 1; b.isServe = false; b.netted = false;
  CT._applyShot(g, h, CT._computeShot(g, h, { aim: 0, landX: c.x + lx, pace: 1, spinDir: 1, curve: 0, depth: 1 }, 0));
  for (let i = 0; i < 120 && g.phase === 'rally' && !hits.includes(1); i++) CT.updateGame(g, 1 / 60);
  return hits.includes(1);
}

test('a smash from the net beats a Pro CPU at the net unless it is hit at its body', () => {
  assert.ok(!smashAtNetPlayer('pro', 3), 'no time to get the racket across to a smash 1.5 m away');
  assert.ok(!smashAtNetPlayer('pro', -3));
  assert.ok(smashAtNetPlayer('pro', 0.4), 'one at its body is blocked');
});

test('i lob you too: a lob hit off their lob that wins the point', () => {
  const CT = loadEngine();
  const win = { winner: 0, text: 'Winner', result: 'point', server: 1, shots: 4, tiebreak: false, games: [0, 0] };
  const rally = (theirs, ours, p = win) => {
    const t = CT.createAchievementTracker(0, 'club');
    t.hit({ side: 1, kind: 'serve', kmh: 150 });
    t.hit({ side: 0, kind: 'ground', wing: 'fh', spin: 'Topspin' });
    t.hit({ side: 1, kind: 'ground', wing: 'fh', spin: theirs });
    t.hit({ side: 0, kind: 'ground', wing: 'fh', spin: ours });
    return plain(t.point(p).earned);
  };
  assert.deepEqual(rally('Lob', 'Lob'), ['lobBack']);
  assert.deepEqual(rally('Topspin', 'Lob'), [], 'their ball was not a lob');
  assert.deepEqual(rally('Lob', 'Topspin'), [], 'ours was not a lob');
  assert.deepEqual(rally('Lob', 'Lob', { ...win, text: 'Out' }), [], 'not a winner');
});

test('match achievements: demolition, the machine, servebot, pushed to the limit', () => {
  const CT = loadEngine();
  // plays one set: `serve` and `rally` say how each of our points is won
  const play = ({ won = 6, winners = 0, aces = 0, ue = 0, unreturned = 0, returned = 0, mode = 'pro' }) => {
    const t = CT.createAchievementTracker(0, mode);
    const earned = [];
    const pt = (d) => { const r = t.point({ result: 'point', shots: 4, tiebreak: false, games: [0, 0], ...d }); earned.push(...r.earned); return r; };
    for (let i = 0; i < winners; i++) pt({ winner: 0, text: 'Winner', server: 1 });
    for (let i = 0; i < aces; i++) { t.hit({ side: 0, kind: 'serve', kmh: 150 }); pt({ winner: 0, text: 'Ace', server: 0, shots: 1 }); }
    for (let i = 0; i < ue; i++) { t.hit({ side: 1, kind: 'ground' }); t.hit({ side: 0, kind: 'ground' }); pt({ winner: 1, text: 'Net', server: 1 }); }
    // a return they miss, and a serve they return before losing the point
    for (let i = 0; i < unreturned; i++) { t.hit({ side: 0, kind: 'serve' }); t.hit({ side: 1, kind: 'ground' }); pt({ winner: 0, text: 'Out', server: 0, shots: 2 }); }
    for (let i = 0; i < returned; i++) { t.hit({ side: 0, kind: 'serve' }); t.hit({ side: 1, kind: 'ground' }); t.hit({ side: 0, kind: 'ground' }); t.hit({ side: 1, kind: 'ground' }); pt({ winner: 0, text: 'Out', server: 0 }); }
    pt({ winner: won === 6 ? 0 : 1, text: 'Out', server: 1, result: 'set', games: [won, 6 - won + (won === 6 ? 0 : 6)] });
    return earned.filter((id) => ['demolition', 'machine', 'servebot', 'limit'].includes(id));
  };
  assert.deepEqual(play({ winners: 24 }), ['machine']);
  assert.deepEqual(play({ winners: 25 }), ['demolition', 'machine']);
  assert.deepEqual(play({ winners: 30, won: 3 }), ['demolition'], 'demolition needs no win');
  assert.deepEqual(play({ winners: 1, ue: 1, returned: 1 }), []);
  assert.deepEqual(play({ ue: 1, returned: 1 }), ['limit']);
  assert.deepEqual(play({ ue: 1, aces: 1, returned: 1 }), []);
  assert.deepEqual(play({ ue: 1, aces: 1, unreturned: 1, returned: 1 }), ['servebot'], '2 of 3 unreturned');
  assert.deepEqual(play({ ue: 1, unreturned: 1, returned: 1 }), ['limit'], 'half is not more than half');
  assert.deepEqual(play({ ue: 1, won: 3, unreturned: 3 }), [], 'only for a win');
  assert.deepEqual(play({ winners: 25, mode: 'club' }), [], 'Pro only');
  assert.deepEqual(play({ ue: 1, aces: 1, unreturned: 1, returned: 1, mode: 'online' }), [], 'not online either');
});

test("opponent stats: a tracker for side 1 counts their points, aces and double faults, and the record keeps them apart", () => {
  const CT = loadEngine();
  const m = CT.createMatch(1);
  const me = CT.createAchievementTracker(0, 'club'), them = CT.createAchievementTracker(1, 'club');
  const rec = { earned: {}, stats: {} };
  // side 1 serves: ace, double fault, ace, winner (them), winner (me)
  for (const [w, text] of [[1, 'Ace'], [0, 'Double fault'], [1, 'Ace'], [1, 'Winner'], [0, 'Winner']]) {
    const server = CT.currentServer(m);
    assert.equal(server, 1);
    const result = CT.awardPoint(m, w);
    const d = { winner: w, text, result, server, shots: text === 'Winner' ? 4 : 1, tiebreak: false, games: m.games.slice() };
    CT.recordAchievements(rec, me.point(d), 'club');
    CT.recordOppStats(rec, them.point(d), 'club');
  }
  const t = them.state().totals, u = me.state().totals;
  assert.equal(t.points, 3); assert.equal(t.aces, 2); assert.equal(t.doubleFaults, 1); assert.equal(t.winners, 1);
  assert.equal(u.points, 2); assert.equal(u.aces, 0); assert.equal(u.winners, 1);
  const o = CT.oppStats(rec, 'club'), s = CT.achievementStats(rec, 'club');
  assert.equal(o.aces, 2); assert.equal(o.points, 3); assert.equal(s.aces, 0); assert.equal(s.points, 2);
  assert.equal(CT.oppStats(rec, 'all').aces, 2);
  assert.equal(CT.oppStats(rec, 'pro').aces, 0);
});

test('the distance each player runs in rallies is a match stat, and carries on across a resume', () => {
  const CT = loadEngine(5);
  const opts = { p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], ...levelOpts(CT, 'club') };
  let t = CT.createAchievementTracker(0, 'club'), u = CT.createAchievementTracker(1, 'club'), saved = null, r = null;
  const ev = (type, d) => { if (t[type]) { t[type](d); u[type](d); } };
  const g = CT.createGame({ ...opts, onEvent: (type, d) => {
    ev(type, d);
    if (type === 'point' && !saved && g.match.games[0] + g.match.games[1] >= 2) saved = JSON.parse(JSON.stringify({ game: CT.saveGameState(g), t: t.state(), u: u.state() }));
  } });
  for (let i = 0; i < 60 * 60 * 20 && !saved; i++) CT.updateGame(g, 1 / 60);
  assert.ok(saved, 'got to a save point');
  [t, u].forEach((x, i) => assert.ok(Math.abs(x.state().totals.distance - g.players[i].run) < 1e-6, 'matches the metres run'));
  assert.ok(t.state().totals.distance > 50, 'ran a fair way in two games: ' + t.state().totals.distance);
  // picked up again, it keeps counting from where it was
  t = CT.createAchievementTracker(0, 'club', saved.t); u = CT.createAchievementTracker(1, 'club', saved.u);
  r = CT.createGame({ ...opts, resume: saved.game, onEvent: (type, d) => ev(type, d) });
  for (let i = 0; i < 60 * 60 * 30 && !r.match.over; i++) CT.updateGame(r, 1 / 60);
  [t, u].forEach((x, i) => assert.ok(Math.abs(x.state().totals.distance - r.players[i].run) < 1e-6, 'still matches after the resume'));
});

test('a dead ball stops bouncing and rolls (no endless bounce sounds)', () => {
  const CT = loadEngine();
  const b = { pos: { x: 0, y: 5, z: 1 }, vel: { x: 0, y: 1, z: 0 }, spin: 0, side: 0, active: true, inFlight: true };
  let n = 0, lastAt = 0;
  for (let i = 0; i < 240 * 10; i++) if (CT.stepBall(b, 1 / 240) === 'bounce') { n++; lastAt = i; }
  assert.ok(n > 3 && n < 20, `bounced ${n} times`);
  assert.ok(lastAt < 240 * 6, 'bounces end within 6 s');
  assert.equal(b.pos.z, CT.PHYS.R);
  assert.equal(b.vel.z, 0);
});

test('a serve swiped down goes the way it was swiped, as a slice serve', () => {
  const CT = loadEngine(5);
  // the same diagonal swiped up-right and down-right (screen y grows down)
  const path = (dy) => [0, 1, 2, 3, 4].map((i) => ({ x: i * 40, y: i * dy, t: i * 30 }));
  const serve = (dy) => {
    const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'cpu'], firstServer: 0, ...levelOpts(CT, 'club') });
    while (g.phase !== 'preServe') CT.updateGame(g, 1 / 60);
    CT.requestToss(g, 0);
    while (g.ball.vel.z > 0) CT.updateGame(g, 1 / 240);
    const input = CT.Input.swipeToInput(path(dy), 400);
    return { shot: CT._computeShot(g, g.players[0], input, 0), input };
  };
  const up = serve(-60), down = serve(60);
  assert.ok(down.input.aim < 0, 'a down-right swipe is still mirrored for a slice');
  const sideways = (s) => s.vel.x * Math.sign(s.vel.y);  // + = towards the server's right
  assert.ok(Math.abs(sideways(down.shot) - sideways(up.shot)) < 0.5,
    `down-right ${sideways(down.shot).toFixed(2)} vs up-right ${sideways(up.shot).toFixed(2)}`);
  assert.ok(down.shot.spin < 0 && up.shot.spin > 0, 'down is a slice serve, up has topspin');
});

// ---- jumping shots (2026-12-26) ----
// A ball at shoulder height or above, slowish, on the player's set wing.
function jumpSetup(CT, who, wing) {
  const g = CT.createGame({ p0: who, p1: 'octopus', control: ['human', 'cpu'], autoMove: [true, false], ...levelOpts(CT, 'pro') });
  const p = g.players[0];
  Object.assign(p, { x: 0, y: -13, tx: 0, ty: -13 });
  Object.assign(g.ball, { pos: { x: (wing === 'fh' ? 0.75 : -0.75), y: -12.65, z: 1.9 }, vel: { x: 0, y: -12, z: -1 }, bounces: 1, active: true, inFlight: true, lastHitter: 1 });
  g.phase = 'rally';
  return { g, p };
}

test('only Philosopher\'s forehand and Octopus\'s backhand jump, at a high slow ball swiped at full pace with topspin', () => {
  const CT = loadEngine(1);
  const kind = (who, wing, input) => { const { g, p } = jumpSetup(CT, who, wing); return CT._computeShot(g, p, { aim: 0, landX: 2, depth: 1, curve: 0, ...input }, 0).kind; };
  assert.equal(kind('philosopher', 'fh', { pace: 1, spinDir: 1 }), 'jump');
  assert.equal(kind('octopus', 'bh', { pace: 1, spinDir: 1 }), 'jump');
  assert.equal(kind('philosopher', 'bh', { pace: 1, spinDir: 1 }), 'power');
  assert.equal(kind('octopus', 'fh', { pace: 1, spinDir: 1 }), 'power');
  assert.equal(kind('philosopher', 'fh', { pace: 0.6, spinDir: 1 }), 'power', 'a slower swipe is a normal power shot');
  assert.equal(kind('philosopher', 'fh', { pace: 1, spinDir: -1 }), 'power', 'a slice is no jump');
  // a fast ball, or one met on the run, is no jump either
  const { g, p } = jumpSetup(CT, 'philosopher', 'fh');
  g.ball.vel = { x: 0, y: -24, z: -1 };
  assert.equal(CT._computeShot(g, p, { aim: 0, landX: 2, depth: 1, pace: 1, spinDir: 1 }, 0).kind, 'power');
  assert.equal(kind('philosopher', 'fh', { pace: 1, spinDir: 1, run: 0.8 }), 'power');
});

test('a jumping shot is faster than a power shot, and leaves the player unable to turn or speed up until they have landed and recovered', () => {
  const CT = loadEngine(1);
  let s = jumpSetup(CT, 'philosopher', 'fh');
  const power = CT._computeShot(s.g, s.p, { aim: 0, landX: 2, depth: 1, pace: 0.75, spinDir: 1 }, 0);
  const jump = CT._computeShot(s.g, s.p, { aim: 0, landX: 2, depth: 1, pace: 1, spinDir: 1 }, 0);
  const sp = (v) => Math.hypot(v.x, v.y, v.z);
  assert.ok(sp(jump.vel) > sp(power.vel) * 1.1, `${sp(jump.vel)} vs ${sp(power.vel)}`);
  CT._applyShot(s.g, s.p, jump);
  assert.ok(CT.jumpPhase(s.g, s.p) >= 0);
  // (a winner: it would hit the far wall and end the point before the player's run)
  s.g.ball.active = false;
  s.p.tx = 4; s.p.ty = -10;
  const lock = CT.JUMP.air + CT.JUMP.recover;
  for (let t = 0; t < lock - 0.02; t += 1 / 120) CT.updateGame(s.g, 1 / 120 / s.g.timeScale);
  assert.ok(Math.abs(s.p.x) < 0.05, 'still where they jumped: ' + s.p.x);
  for (let t = 0; t < 0.4; t += 1 / 120) CT.updateGame(s.g, 1 / 120 / s.g.timeScale);
  assert.equal(CT.jumpPhase(s.g, s.p), -1);
  assert.ok(s.p.x > 0.3, 'then off again: ' + s.p.x);
});

test('a Pro CPU jumps into the open court, not down the middle', () => {
  let jumps = 0, wide = 0;
  for (let i = 0; i < 30; i++) {
    const CT = loadEngine(200 + i);
    const g = CT.createGame({ p0: 'philosopher', p1: 'octopus', control: ['human', 'cpu'], ...levelOpts(CT, 'pro') });
    const [o, c] = g.players;
    Object.assign(o, { x: i % 2 ? 1.5 : -1.5, y: -13 });
    Object.assign(c, { x: 0, y: 13, plan: { slack: 0.6, jump: true, wing: 'bh' } });
    Object.assign(g.ball, { pos: { x: 0.75, y: 12.65, z: 1.9 }, vel: { x: 0, y: 12, z: -1 }, bounces: 1, active: true, inFlight: true, lastHitter: 0 });
    g.phase = 'rally';
    CT._cpuHit(g, c);
    if (g.lastShot.kind !== 'jump') continue;
    jumps++;
    if (Math.abs(CT.flight(g.ball.pos, g.ball.vel, g.ball.spin, g.ball.side).land.x) > 2) wide++;   // (mistiming drifts it in a little)
  }
  assert.ok(jumps >= 10, `${jumps} jumps`);
  assert.ok(wide >= jumps * 0.8, `${wide} of ${jumps} wide`);
});

test('a jumping shot is full power however tired, and one that costs more stamina than is left roots the player for a second after landing', () => {
  const CT = loadEngine(1);
  const input = { aim: 0, landX: 2, depth: 1, pace: 1, spinDir: 1 };
  const sp = (v) => Math.hypot(v.x, v.y, v.z);
  let s = jumpSetup(CT, 'philosopher', 'fh');
  const fresh = CT._computeShot(s.g, s.p, input, 0);
  s = jumpSetup(CT, 'philosopher', 'fh');
  s.p.stamina = 3;
  const tired = CT._computeShot(s.g, s.p, input, 0);
  assert.equal(tired.kind, 'jump');
  assert.ok(Math.abs(sp(tired.vel) - sp(fresh.vel)) < 0.5, `${sp(tired.vel)} vs ${sp(fresh.vel)}`);
  // out of breath: no moving until a second after landing and recovering
  CT._applyShot(s.g, s.p, tired);
  assert.ok(s.g.lastShot.gassed);
  // (the ball is taken out of play, so the point doesn't end: at the end of a point everyone pulls up)
  Object.assign(s.g.ball, { active: false, inFlight: false });
  s.p.tx = 4; s.p.ty = -10;
  const step = (secs) => { for (let t = 0; t < secs; t += 1 / 120) CT.updateGame(s.g, 1 / 120 / s.g.timeScale); };
  step(CT.JUMP.air + CT.JUMP.recover + 0.95);
  assert.ok(Math.abs(s.p.x) < 0.05, 'still rooted: ' + s.p.x);
  step(0.4);
  assert.ok(s.p.x > 0.3, 'then off again: ' + s.p.x);
  // with the stamina for it, they're off as soon as they've landed
  s = jumpSetup(CT, 'philosopher', 'fh');
  CT._applyShot(s.g, s.p, CT._computeShot(s.g, s.p, input, 0));
  assert.ok(!s.g.lastShot.gassed);
});

test('a player who reads a ball going well out pulls up where they are, rather than running back to their spot', () => {
  const CT = loadEngine(1);
  const g = CT.createGame({ p0: 'philosopher', p1: 'octopus', control: ['human', 'cpu'], autoMove: [true, false], ...levelOpts(CT, 'club') });
  const p = g.players[0];
  // running hard to their left, with the ball sailing 3 m long
  Object.assign(p, { x: 2, y: -13, tx: -3, ty: -13, v: 5, dirX: -1, dirY: 0, reactUntil: 0 });
  Object.assign(g.ball, { pos: { x: 0, y: 8, z: 1.5 }, vel: { x: 0, y: -24, z: 4 }, spin: 0, side: 0, bounces: 0, active: true, inFlight: true, lastHitter: 1 });
  g.phase = 'rally';
  CT._cpuPlan(g, p);
  assert.ok(p.braking, 'pulling up');
  for (let t = 0; t < 1; t += 1 / 120) CT.updateGame(g, 1 / 120 / g.timeScale);
  // slows to a stop on the line it was running (5 m/s at 8 m/s² is ~1.6 m)
  assert.ok(!p.moving && p.x < 1 && p.x > -0.5, 'stopped at ' + p.x.toFixed(2));
  assert.ok(Math.abs(p.y + 13) < 0.05, 'no turning back: ' + p.y.toFixed(2));
});

test('at the end of a point both players slow to a stop instead of heading home', () => {
  const CT = loadEngine(1);
  const g = CT.createGame({ p0: 'philosopher', p1: 'octopus', control: ['human', 'cpu'], autoMove: [true, false], ...levelOpts(CT, 'club') });
  const [a, c] = g.players;
  Object.assign(a, { x: 3, y: -12, tx: 0, ty: -13, v: 4, dirX: -1, dirY: 0, reactUntil: 0 });
  Object.assign(c, { x: -3, y: 12, tx: 0, ty: 13, v: 4, dirX: 1, dirY: 0, reactUntil: 0 });
  // a ball bouncing well out ends the point
  Object.assign(g.ball, { pos: { x: 6.5, y: 10, z: 0.2 }, vel: { x: 0, y: 2, z: -3 }, spin: 0, side: 0, bounces: 0, active: true, inFlight: true, lastHitter: 0 });
  g.phase = 'rally'; g.shots = 3;
  for (let t = 0; t < 1.2; t += 1 / 120) CT.updateGame(g, 1 / 120 / g.timeScale);
  assert.equal(g.phase, 'pointOver');
  for (const p of [a, c]) assert.ok(!p.moving && Math.abs(Math.abs(p.x) - 2) < 0.6, 'stopped at ' + p.x.toFixed(2));
});

test('nobody lunges at a serve, so a serve past the returner is an ace', () => {
  // (about one every other set, so four sets can be unlucky: play on, up to
  // 12, until there are two. With lunges at serves there were none in 12.)
  let aces = 0, serveLunges = 0, sets = 0;
  for (; sets < 4 || (aces < 2 && sets < 12); sets++) {
    const CT = loadEngine(200 + sets);
    const ug = CT.updateGame;
    CT.updateGame = (g, dt) => {
      const was = g.players.map((p) => p.lungeFrom);
      ug(g, dt);
      g.players.forEach((p, j) => { if (p.lungeFrom !== was[j] && g.ball.isServe) serveLunges++; });
    };
    const r = playSet(CT, { p0: 'octopus', p1: 'philosopher', control: ['cpu', 'cpu'], extra: levelOpts(CT, 'club') });
    aces += (r.stats.endings['Ace:0'] || 0) + (r.stats.endings['Ace:1'] || 0);
  }
  assert.equal(serveLunges, 0);
  assert.ok(aces >= 2, `${aces} aces in ${sets} sets`);
});

// ---------------- the rooftop: parked cars and the parapet ----------------
// A car side-on at x = 10 (nose to the court), and a ball flown at it.
const CAR = { x: 10, y: 0, face: 1, len: 4.4, wid: 1.8, prof: [[0, 0.5], [0.3, 0.8], [1.2, 0.9], [2.2, 1.4], [3.4, 1.4], [4.2, 0.95], [4.4, 0.6]] };
function flyAtScenery(CT, pos, vel, secs = 1.5, cars = [CAR]) {
  CT.setScenery({ x: 28, cars });
  const b = CT.makeBall();
  Object.assign(b, { pos: { ...pos }, vel: { ...vel }, active: true, inFlight: true });
  const hits = [], path = [];
  for (let t = 0; t < secs && b.active; t += CT.PHYS.DT) {
    const from = { ...b.pos };
    CT.stepBall(b, CT.PHYS.DT);
    const h = CT.hitScenery(b, from);
    if (h) hits.push(h);
    path.push({ ...b.pos });
  }
  return { b, hits, path };
}

test('a parked car swallows the ball, whether it strikes the nose, the flank or the roof', () => {
  const CT = loadEngine(1);
  const gone = (r, msg) => {
    assert.equal(r.hits.length, 1, msg);
    assert.equal(r.hits[0].what, 'car', msg);
    assert.equal(r.b.active, false, msg);
    const p = r.path[r.path.length - 1], h = r.hits[0];
    assert.ok(Math.hypot(p.x - h.x, p.y - h.y, p.z - h.z) < 1e-9, msg + ': stays where it went in');
  };
  // low, at the car's nose
  const nose = flyAtScenery(CT, { x: 5, y: 0, z: 0.5 }, { x: 15, y: 0, z: 1 });
  gone(nose, 'nose');
  assert.ok(nose.hits[0].x < CAR.x - CAR.len / 2, 'at the nose: ' + nose.hits[0].x);
  // along the bay, into its flank
  const flank = flyAtScenery(CT, { x: 10, y: -5, z: 0.4 }, { x: 0, y: 10, z: 1.5 });
  gone(flank, 'flank');
  assert.ok(flank.hits[0].y < -CAR.wid / 2, 'at the side');
  // dropped on the roof
  const roof = flyAtScenery(CT, { x: 10.5, y: 0, z: 4 }, { x: 0, y: 0, z: 0 }, 1.2);
  gone(roof, 'roof');
  assert.ok(Math.abs(roof.hits[0].z - (1.4 + CT.PHYS.R)) < 0.02, 'on the roof: ' + roof.hits[0].z);
  // and a ball that misses it flies on
  assert.equal(flyAtScenery(CT, { x: 5, y: 3, z: 0.5 }, { x: 15, y: 0, z: 1 }).hits.length, 0);
});

test('the parapet stops a low ball, a ball over it falls off the roof, and the deck stops at the edge', () => {
  const CT = loadEngine(1);
  const E = CT.ROOF.EDGE;
  const low = flyAtScenery(CT, { x: 0, y: 14, z: 0.4 }, { x: 0, y: 18, z: 1 }, 1);
  assert.equal(low.hits[0].what, 'wall');
  assert.ok(low.path.every((p) => p.y <= E - CT.PHYS.R + 1e-6), 'stays on the roof');
  assert.ok(low.b.vel.y < 0, 'comes back');
  const high = flyAtScenery(CT, { x: 0, y: 14, z: 1.8 }, { x: 0, y: 18, z: 1 }, 3);
  assert.equal(high.hits.length, 0);
  assert.ok(high.b.pos.y > E + 1 && high.b.pos.z < -3, 'gone over the edge: ' + JSON.stringify(high.b.pos));
  assert.ok(CT.onDeck(0, E - 0.1) && !CT.onDeck(0, E + 1) && !CT.onDeck(30, 0) && CT.onDeck(0, CT.ROOF.BACK + 0.1));
});

test('mid-rally, a ball into a car or over the edge is called like a bounce there: out before it bounced, a winner after', () => {
  const CT = loadEngine(1);
  CT.setScenery({ x: 28, cars: [] });
  const call = (ball, secs = 2) => {
    const pts = [];
    const g = CT.createGame({ p0: 'octopus', p1: 'philosopher', control: ['human', 'human'], autoMove: [false, false], onEvent: (t, d) => { if (t === 'point') pts.push(d); } });
    g.phase = 'rally';
    Object.assign(g.ball, { active: true, inFlight: true, lastHitter: 0, isServe: false, netted: false, ...ball });
    for (let t = 0; t < secs && !pts.length; t += 1 / 120) CT.updateGame(g, 1 / 120 / g.timeScale);
    return pts[0];
  };
  // hit long over everything, no bounce: out (it was off the roof before it came down)
  const out = call({ bounces: 0, pos: { x: 0, y: 5, z: 3 }, vel: { x: 0, y: 25, z: 4 } });
  assert.equal(out.text, 'Out'); assert.equal(out.winner, 1);
  // bounced in, then carried over the parapet: a winner
  const over = call({ bounces: 1, pos: { x: 0, y: 12, z: 1.6 }, vel: { x: 0, y: 25, z: 4 } });
  assert.equal(over.text, 'Winner'); assert.equal(over.winner, 0);
  // bounced in, then into a car in the bays before it could bounce again: a winner
  CT.setScenery({ x: 28, cars: [{ ...CAR, x: 10.8, y: 8 }] });
  const car = call({ bounces: 1, pos: { x: 4, y: 8, z: 0.6 }, vel: { x: 20, y: 0, z: 0.5 } });
  assert.equal(car.text, 'Winner'); assert.equal(car.winner, 0);
});
