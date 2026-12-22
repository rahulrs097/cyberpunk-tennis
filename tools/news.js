#!/usr/bin/env node
// Writes js/news.js, the game's own copy of CHANGELOG.md's released notes,
// for the What's new screen (it has to work offline, so it ships with the
// game instead of being fetched). `npm run bump` runs this; run it by hand
// (`node tools/news.js`) after fixing the wording of a released note.
// tests/version.test.js checks js/news.js matches CHANGELOG.md.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

// [{ v, date, notes: [line, ...] }], newest first, without Unreleased
function releases(changelog) {
  const out = [];
  let cur = null, last = null;
  for (const line of changelog.split('\n')) {
    const h = /^## (\d+\.\d+\.\d+) - (\d{4}-\d{2}-\d{2})\s*$/.exec(line);
    if (/^## /.test(line)) { cur = h ? { v: h[1], date: h[2], notes: [] } : null; if (cur) out.push(cur); last = null; continue; }
    if (!cur) continue;
    const item = /^- (.*)$/.exec(line);
    if (item) { last = item[1].trim(); cur.notes.push(last); }
    else if (last !== null && /^\s+\S/.test(line)) cur.notes[cur.notes.length - 1] = (last += ' ' + line.trim());
    else last = null;
  }
  // (Markdown bold and code marks are for GitHub; the game shows plain text)
  for (const r of out) r.notes = r.notes.map((n) => n.replace(/\*\*|`/g, ''));
  return out;
}

function source(changelog, version) {
  return `// Made by tools/news.js from CHANGELOG.md: don't edit by hand.
// The game's version and what changed in each release, for What's new.
(function () {
  const CT = (window.CT = window.CT || {});
  CT.VERSION = ${JSON.stringify(version)};
  CT.NEWS = ${JSON.stringify(releases(changelog), null, 2).replace(/\n/g, '\n  ')};
})();
`;
}

function write() {
  const log = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  fs.writeFileSync(path.join(root, 'js/news.js'), source(log, version));
}

module.exports = { releases, source, write };
if (require.main === module) write();
