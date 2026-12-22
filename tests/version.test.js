// The game's version (CHANGELOG.md says how it's numbered and released).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const version = JSON.parse(read('package.json')).version;

test('package.json has a MAJOR.MINOR.PATCH version', () => {
  assert.match(version, /^\d+\.\d+\.\d+$/);
});

test('Settings > About shows the same version', () => {
  const m = /<span class="ver" id="appVersion">([^<]*)<\/span>/.exec(read('index.html'));
  assert.ok(m, 'index.html: #appVersion is missing');
  assert.equal(m[1], version, 'index.html shows another version than package.json: use npm run bump');
});

test('CHANGELOG.md has notes for this version, newest first, under Unreleased', () => {
  const heads = [...read('CHANGELOG.md').matchAll(/^## (.+)$/gm)].map((h) => h[1]);
  assert.equal(heads[0], 'Unreleased');
  assert.match(heads[1] || '', new RegExp(`^${version.replace(/\./g, '\\.')} - \\d{4}-\\d{2}-\\d{2}$`), `CHANGELOG.md's newest release should be ${version}`);
});

test("the game's What's new copy (js/news.js) matches CHANGELOG.md", () => {
  const news = require('../tools/news');
  assert.equal(read('js/news.js'), news.source(read('CHANGELOG.md'), version), 'js/news.js is out of date: run node tools/news.js');
  const rel = news.releases(read('CHANGELOG.md'));
  assert.equal(rel[0].v, version);
  for (const r of rel) {
    assert.ok(r.notes.length, `${r.v} has no notes for players`);
    for (const n of r.notes) assert.ok(!/#\d|\bPR\b|\.js\b|`/.test(n), `${r.v}: "${n}" reads like a developer note; players see this`);
  }
});

test('notes that wrap onto a second line stay one note', () => {
  const { releases } = require('../tools/news');
  const r = releases('## Unreleased\n\n- soon\n\n## 1.2.3 - 2027-01-02\n\nIntro.\n\n- First line\n  goes on.\n- **Second** `one`\n\n## 1.2.2 - 2027-01-01\n\n- Old\n');
  assert.deepEqual(r, [{ v: '1.2.3', date: '2027-01-02', notes: ['First line goes on.', 'Second one'] }, { v: '1.2.2', date: '2027-01-01', notes: ['Old'] }]);
});
