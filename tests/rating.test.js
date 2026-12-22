// The hidden online rating (js/rating.js): Elo kept on the phone, rated
// quick matches only, a match closed part way costs the one who closed it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
// (objects made in the sandbox: compared by value)
const same = (a, b, msg) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, msg);

function load(store = {}) {
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const sandbox = { Math, JSON, Number, localStorage };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'rating.js'), 'utf8'), sandbox, { filename: 'rating.js' });
  return { R: sandbox.CT.Rating, store };
}

test('a new player starts at 1200 and moves 20 for an even win', () => {
  const { R } = load();
  same(R.mine(), { r: 1200, n: 0 });
  R.begin(1200);
  same(R.settle(1), { r: 1220, n: 1 });
  assert.equal(R.load().w, 1);
});

test('beating a stronger player is worth more than beating a weaker one', () => {
  const me = { r: 1500, n: 50, w: 25 };
  assert.ok(R0().update(me, 1700, 1).r - 1500 > R0().update(me, 1300, 1).r - 1500);
  assert.equal(R0().update(me, 1500, 1).r, 1510);   // settled players: K 20
  assert.ok(Math.abs(R0().expected(1500, 1500) - 0.5) < 1e-9);
});
function R0() { return load().R; }

test('a match counts as lost until it ends, and a closed app keeps the loss', () => {
  const { R, store } = load();
  R.begin(1200);
  assert.equal(R.load().r, 1200, 'nothing changes while it is going on');
  const again = load(store).R;   // the app was closed and opened again
  same(again.settleLeftover(), { r: 1180, n: 1 });
  assert.equal(again.settleLeftover(), null, 'only once');
});

test('a dropped link (score null) clears the match without changing anything', () => {
  const { R } = load();
  R.begin(1400);
  same(R.settle(null), { r: 1200, n: 0 });
  assert.equal(R.load().pending, null);
});

test('a made-up rating from the other phone is ignored', () => {
  const { R } = load();
  for (const bad of [null, 5, 'x', {}, { r: 1e9, n: 1 }, { r: 1500, n: -1 }, { r: 1500, n: 1.5 }, { r: '1500', n: 2 }, { r: NaN, n: 0 }])
    if (!(bad && typeof bad.r === 'string')) assert.equal(R.clean(bad), null, JSON.stringify(bad));
  same(R.clean({ r: 1500.4, n: 3, evil: '<b>' }), { r: 1500, n: 3 });
});

test('a broken save starts again from 1200', () => {
  const { R } = load({ 'ct.rating': '{"r":"lots"' });
  same(R.mine(), { r: 1200, n: 0 });
});
