#!/usr/bin/env node
// Releases a new version of the game: `npm run bump patch|minor|major`, or
// `npm run bump 1.4.0`. It sets the version in package.json and in Settings >
// About (index.html), and moves CHANGELOG.md's Unreleased notes under the new
// version with today's date, and rewrites js/news.js (What's new). Commit
// the result; on main, GitHub Actions
// (.github/workflows/release.yml) tags it and makes the GitHub release.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const file = (f) => path.join(root, f);
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function next(current, how) {
  if (SEMVER.test(how)) return how;
  const [, a, b, c] = SEMVER.exec(current).map(Number);
  if (how === 'major') return `${a + 1}.0.0`;
  if (how === 'minor') return `${a}.${b + 1}.0`;
  if (how === 'patch') return `${a}.${b}.${c + 1}`;
  throw new Error('usage: npm run bump patch|minor|major|X.Y.Z');
}

const pkg = JSON.parse(fs.readFileSync(file('package.json'), 'utf8'));
const from = pkg.version;
const to = next(from, process.argv[2] || '');
const today = new Date().toISOString().slice(0, 10);

let log = fs.readFileSync(file('CHANGELOG.md'), 'utf8');
if (log.includes(`\n## ${to} `)) throw new Error(`CHANGELOG.md already has ${to}`);
const m = /\n## Unreleased\n([\s\S]*?)(?=\n## )/.exec(log);
if (!m || !m[1].trim()) throw new Error('Nothing under "## Unreleased" in CHANGELOG.md: add a line for each change first');
log = log.replace(m[0], `\n## Unreleased\n\n## ${to} - ${today}\n\n${m[1].trim()}\n`);
fs.writeFileSync(file('CHANGELOG.md'), log);

pkg.version = to;
fs.writeFileSync(file('package.json'), fs.readFileSync(file('package.json'), 'utf8').replace(`"version": "${from}"`, `"version": "${to}"`));

const html = fs.readFileSync(file('index.html'), 'utf8');
const shown = /(<span class="ver" id="appVersion">)[^<]*(<\/span>)/;
if (!shown.test(html)) throw new Error('index.html: #appVersion not found');
fs.writeFileSync(file('index.html'), html.replace(shown, `$1${to}$2`));

require('./news').write();
console.log(`${from} -> ${to}`);
