// What an online guest takes from the host (game.js: applySnapshot, cleanEvent,
// cleanStart). The host's phone is someone else's, in a quick match a
// stranger's, so a doctored message must not get anything of its own onto the
// guest's phone, while everything a real host sends has to arrive as it was.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadEngine, makeBot } = require('./engine');

const wire = (v) => JSON.parse(JSON.stringify(v));
const js = (f) => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');

// An online match with every event and a snapshot every 50 ms as the guest's
// phone would get them. `play(g)` acts for the guest's side each frame.
function hostMatch(CT, opts, secs, play) {
  const events = [], snaps = [];
  let g = null;
  g = CT.createGame({ p0: 'octopus', p1: 'philosopher', timeScale: 1, control: ['cpu', 'remote'], autoMove: [false, true], format: 'tb', ...opts,
    onEvent: (type, d) => { if (g) events.push({ type, d: wire(d) }); } });
  const act = play(g);
  for (let f = 0; f < secs * 60 && g.phase !== 'matchOver'; f++) {
    act();
    CT.updateGame(g, 1 / 60);
    if (f % 3 === 0) snaps.push(wire(CT.snapshot(g)));
  }
  snaps.push(wire(CT.snapshot(g)));
  return { events, snaps };
}

// a few matches: good and poor play, a server who won't serve, all formats
let kept = null;
function matches() {
  if (kept) return kept;
  const CT = loadEngine(3);
  const bot = (skill, style) => (g) => makeBot(CT, g, 1, skill, CT.rand, style);
  const cpu = CT.levelOpts('club');
  const all = [
    hostMatch(CT, cpu, 240, bot(0.4)),
    hostMatch(CT, { ...CT.levelOpts('pro'), p0: 'philosopher', p1: 'octopus', firstServer: 1 }, 240, bot(1.6)),
    hostMatch(CT, { ...cpu, format: 'bo3', control: ['cpu', 'cpu'], cpuErr: 3 }, 1500, () => () => {}),
    // the guest never serves (the serve clock), or tosses and never swings
    hostMatch(CT, { ...cpu, firstServer: 1, serveClock: 5 }, 14, () => () => {}),
    hostMatch(CT, { ...cpu, firstServer: 1 }, 8, (g) => () => { if (g.phase === 'preServe') CT.requestToss(g, 1); }),
  ];
  return (kept = { CT, events: all.flatMap((m) => m.events), snaps: all.flatMap((m) => m.snaps) });
}
const newGuest = (CT) => CT.createGame({ p0: 'octopus', p1: 'philosopher', timeScale: 1, control: ['remote', 'human'], remote: true, format: 'tb' });

test("online: a real host's events reach the guest exactly as they were", () => {
  const { CT, events } = matches();
  const seen = {};
  for (const { type, d } of events) {
    seen[type] = (seen[type] || 0) + 1;
    assert.deepEqual(wire(CT.cleanEvent(type, d)), d, type);
  }
  for (const type of ['serveReady', 'toss', 'hit', 'whiff', 'bounce', 'net', 'lineCall', 'fault', 'point', 'matchOver']) assert.ok(seen[type], `no ${type} event was tried`);
  assert.deepEqual(wire(CT.cleanEvent('parked', { side: 1 })), { side: 1 });
});

test('online: every word the engine puts in an event is let through', () => {
  const { CT } = matches();
  const src = js('game.js').split('\n');
  const words = (line, re = /'([A-Z][^']*)'/g) => src.filter((l) => line.test(l)).flatMap((l) => [...l.matchAll(re)].map((m) => m[1]));
  const check = (list, n, keeps) => { const all = [...new Set(list)]; assert.ok(all.length >= n, String(all)); for (const w of all) assert.equal(keeps(w), w); };
  check(words(/swingMiss\(g, p, |emit\(g, 'whiff'/), 6, (reason) => CT.cleanEvent('whiff', { side: 0, reason }).reason);
  check(words(/pointTo\(g, /), 5, (text) => CT.cleanEvent('point', { winner: 0, text }).text);
  check(words(/[^.]fault\(g, /).filter((w) => w !== 'Double fault'), 3, (text) => CT.cleanEvent('fault', { text }).text);
  check(words(/note = '/), 3, (note) => CT.cleanEvent('hit', { side: 0, note }).note);
  check(words(/\bkind = /, /(?:kind = |\? |: )'([a-zA-Z]+)'/g), 6, (kind) => CT.cleanEvent('hit', { side: 0, kind }).kind);
  assert.deepEqual(new Set(src.flatMap((l) => [...l.matchAll(/emit\(g, '(\w+)'/g)].map((m) => m[1])).filter((t) => t !== 'drill' && !CT.cleanEvent(t, { side: 0, server: 0, winner: 0, x: 0, y: 0, vx: 0, vy: 0, m: 0 }))), new Set(), 'every kind of event');
});

test("online: a real host's snapshots reach the guest exactly as they were", () => {
  const { CT, snaps } = matches();
  assert.ok(snaps.length > 5000);
  const guest = newGuest(CT);
  const bare = (s) => { s.match.log = []; return s; };   // (the guest has no use for the log)
  for (const s of snaps) {
    CT.applySnapshot(guest, wire(s));
    assert.deepEqual(bare(wire(CT.snapshot(guest))), bare(s));
  }
  for (const phase of ['preServe', 'toss', 'rally', 'fault', 'pointOver', 'matchOver']) assert.ok(snaps.some((s) => s.phase === phase), phase);
});

test('online: a score that is not a number never gets in', () => {
  const { CT, snaps } = matches();
  const guest = newGuest(CT);
  const good = snaps.find((s) => s.phase === 'rally');
  CT.applySnapshot(guest, wire(good));
  const before = wire(CT.snapshot(guest));
  const markup = '<img src=x onerror=alert(1)>';
  const bad = (f) => { const s = wire(good); f(s); CT.applySnapshot(guest, s); assert.deepEqual(wire(CT.snapshot(guest)), before); };
  bad((s) => { s.match.games = [markup, 0]; });
  bad((s) => { s.match.points = [0, markup]; });
  bad((s) => { s.match.format = 'set'; s.match.sets = [1, 0]; s.match.over = true; s.match.setLog = [[6, markup]]; });
  bad((s) => { s.match = null; });
  bad((s) => { s.phase = markup; });
  bad((s) => { s.server = 'constructor'; });
  bad((s) => { s.time = null; });
  bad((s) => { s.ball.pos.x = 'NaN'; });
  bad((s) => { delete s.players; });
  for (const junk of [null, undefined, 7, 'st', [], {}]) { CT.applySnapshot(guest, junk); assert.deepEqual(wire(CT.snapshot(guest)), before); }
});

test("online: a snapshot can't change anything of a player's but what it is for", () => {
  const { CT, snaps } = matches();
  const guest = newGuest(CT), s = wire(snaps[0]);
  Object.assign(s.players[0], { ch: { name: 'A stranger' }, side: 1, fwd: 9, speedF: 50, x: 1e300, stamina: 'full', swingWing: '<b>' });
  s.players[1] = JSON.parse('{ "__proto__": { "ch": null }, "x": 1 }');
  CT.applySnapshot(guest, s);
  const [p, q] = guest.players;
  assert.deepEqual([p.ch.name, p.side, p.fwd, p.speedF, p.x, p.stamina, p.swingWing], ['Octopus', 0, 1, 1, 100, 100, 'fh']);
  assert.deepEqual([q.ch.name, q.x], ['Philosopher', 1]);
  for (let i = 0; i < 300; i++) CT.updateGame(guest, 1 / 60);   // and it still runs
  assert.ok(Number.isFinite(p.x) && Number.isFinite(guest.ball.pos.x));
});

// Every value in `v` swapped for `bad`, one at a time.
function doctored(v, bad) {
  const out = [];
  const walk = (at, k) => { if (at[k] && typeof at[k] === 'object') for (const i of Object.keys(at[k])) walk(at[k], i); const was = at[k]; at[k] = bad; out.push(wire(box)); at[k] = was; };
  const box = { v: wire(v) };
  walk(box, 'v');
  return out.map((b) => b.v);
}

test('online: whatever a doctored message holds, none of it is kept as it was', () => {
  const { CT, events, snaps } = matches();
  const biggest = (list) => list.reduce((a, b) => (JSON.stringify(b).length > JSON.stringify(a).length ? b : a));
  const types = [...new Set(events.map((e) => e.type))];
  let tried = 0;
  for (const bad of ['MARK<img>', ['MARK'], { MARK: 'MARK' }, 1e300, -1e300, null]) {
    const fine = (out) => {
      tried++;
      const text = JSON.stringify(out) || '';
      assert.ok(!text.includes('MARK'), text);
      assert.ok(!(text.match(/-?\d+(\.\d+)?(e[+-]?\d+)?/g) || []).some((n) => Math.abs(+n) > 1e7), text);
    };
    for (const type of types) for (const d of doctored(biggest(events.filter((e) => e.type === type).map((e) => e.d)), bad)) fine(CT.cleanEvent(type, d));
    for (const s of doctored(biggest(snaps), bad)) { const guest = newGuest(CT); CT.applySnapshot(guest, s); fine(CT.snapshot(guest)); }
    for (const m of doctored({ p0: 'octopus', p1: 'octopus', timeScale: 1, serveClock: 20, firstServer: 1 }, bad)) if (m && typeof m === 'object') fine(CT.cleanStart(m));
  }
  assert.ok(tried > 500, String(tried));
  for (const type of ['drill', 'chat', 'constructor', '__proto__', 'toString', undefined, 7]) assert.equal(CT.cleanEvent(type, { side: 0 }), null);
});

test('online: a match starts only with characters and rules the game has', () => {
  const { CT } = matches();
  const start = { p0: 'octopus', p1: 'philosopher', timeScale: 1, serveClock: 20, firstServer: 1 };
  assert.deepEqual(wire(CT.cleanStart(start)), start);
  assert.deepEqual(wire(CT.cleanStart({ p0: 'constructor', p1: '__proto__', timeScale: 1e9, serveClock: 'x', firstServer: '1' })),
    { p0: 'philosopher', p1: 'philosopher', timeScale: 1.5, serveClock: null, firstServer: 0 });
  assert.equal(CT.cleanChar('octopus'), 'octopus');
  for (const id of ['toString', 'hasOwnProperty', '', null, {}]) assert.equal(CT.cleanChar(id), 'philosopher');
});

test('online: strangers in a quick match never swap names or pictures', () => {
  const main = js('main.js');
  assert.match(main, /const myProfile = \(\) => \(net\.quick \? undefined : /, 'nothing is sent in a quick match');
  const sent = main.split('\n').filter((l) => /\bprofile: /.test(l) && /send\(/.test(l));
  assert.equal(sent.length, 2, 'the hello and the start');
  for (const l of sent) assert.match(l, /profile: myProfile\(\)/);
  assert.match(main, /net\.friend = CT\.Net\.cleanProfile\(net\.quick \? null : p\)/, 'and nothing that comes is shown');
});
