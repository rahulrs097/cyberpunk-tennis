// Camera swing trial (js/camswing.js): what a tracked swing means as a shot,
// and that its timing counts from the arm's fastest moment. Run with `npm test`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadEngine } = require('./engine');

const CT = loadEngine(1, { location: { search: '' }, document: { baseURI: 'https://example.test/' }, URLSearchParams, URL }, ['camswing.js']);
const S = CT.CamSwing;
// a swing: peak speed (shoulder widths/s), travel dx, dy (player's view, up +)
const swing = (peak, dx, dy, high = false) => {
  const len = Math.hypot(dx, dy);
  return S.swingToInput({ peak, dx, dy, len, steep: Math.abs(dy) / len, high });
};

test('low to high is topspin, high to low a slice, and speed sets pace', () => {
  assert.equal(swing(14, -2, 1.5).spinDir, 1);
  assert.equal(swing(14, -2, -1.5).spinDir, -1);
  assert.equal(swing(14, -2, 1.5).pace, 1);
  assert.ok(swing(5, -2, 1.5).pace < 0.6);
  assert.equal(swing(14, -2, 1.5).over, 0);
});

test('pulled across goes the way it is pulled, swung up and out the other way', () => {
  assert.ok(swing(14, -3, 0.3).aim < -0.2);   // pulled to the left: left
  assert.ok(swing(14, 3, 0.3).aim > 0.2);
  assert.ok(swing(14, -0.6, 2.5).aim > 0.2);  // mostly up: away from the pull
  for (const [dx, dy] of [[-3, 0], [3, 0], [0.1, 3]]) assert.ok(Math.abs(swing(14, dx, dy).aim) <= CT.AIM_FULL);
});

test('a slow steep swing up lobs, a short one drops short', () => {
  assert.equal(swing(5, -0.5, 2.5).lob, true);
  assert.equal(swing(14, -0.5, 2.5).lob, false);
  assert.equal(swing(5, -0.5, 2.5).depth, 1);
  assert.ok(swing(6, -0.8, 0.6).depth < 0.3);
  assert.equal(swing(14, -2.5, 1.5).depth, 1);
});

test('a swing seen late is timed from when the arm was fastest', () => {
  assert.equal(CT.swingLead({ lag: 0.1 }), 0.1);
  assert.equal(CT.swingLead({ lag: 5 }), 0.35);
  assert.equal(CT.swingLead({}), 0);
});
