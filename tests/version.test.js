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
