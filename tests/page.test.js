// The pages themselves: what they let run, and what they say about privacy.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const inlineScripts = (html) => [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const policy = (html) => {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html);
  return Object.fromEntries(m[1].split(';').map((d) => { const [name, ...src] = d.trim().split(/\s+/); return [name, src]; }));
};

test("each page runs its own scripts and nobody else's", () => {
  for (const f of ['index.html', 'privacy.html']) {
    const html = read(f), csp = policy(html);
    const hashes = inlineScripts(html).map((s) => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`);
    assert.deepEqual(csp['script-src'].filter((s) => s !== "'self'").sort(), hashes.sort(), `${f}: an inline script changed, so the script-src in its Content-Security-Policy has to list these hashes`);
    assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script'), `${f}: the policy has to come before the first script`);
    assert.deepEqual(csp['base-uri'], ["'none'"]);
    assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '')), `${f}: an inline handler like onclick="" would be blocked`);
    assert.ok(!/<(?:script|link|img|iframe)[^>]+(?:src|href)="https?:/.test(html), `${f} loads something from another site`);
  }
});

test('nothing is ever put into the page as markup', () => {
  for (const f of fs.readdirSync(path.join(root, 'js'))) {
    assert.ok(!/\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment|eval)\b\s*[=(]|new Function/.test(read('js/' + f)), `js/${f}: use textContent and elements instead`);
  }
});

test('the privacy policy is linked from Settings and says what Google Play asks for', () => {
  const settings = /<div class="overlay" id="settings"[\s\S]*?\n<\/div>\n/.exec(read('index.html'))[0];
  assert.match(settings, /<a [^>]*href="privacy\.html"[^>]*>[\s\S]{0,20}Privacy policy/);
  // names and pictures: the rules are agreed to where they're set
  assert.match(settings, /you agree to the <a href="privacy\.html#rules">rules<\/a>/);
  const html = read('privacy.html');
  assert.match(html, /<title>Privacy policy/);
  assert.match(html, /id="rules"/);
  assert.match(html, /last updated \d+ [A-Z][a-z]+ 20\d\d/);
  assert.match(html, /<a class="back" href="\.\/">/, 'the way back to the game (the Play app has no address bar)');
  assert.match(html, /email address on the game's <a href="https:\/\/play\.google\.com\/store\/apps\/details\?id=com\.almirahgames\.cyberpunktennis">/);
  assert.ok(!/[\w.+-]+@[\w-]+\.\w+/.test(html), 'no email address in the page itself');
});

test('every 3D models choice in Settings is one main.js knows, and Cyberpunk is the default', () => {
  const picks = [...read('index.html').matchAll(/data-models="(\w+)" aria-pressed="(\w+)"/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(picks, [['real', 'false'], ['neon', 'true'], ['off', 'false']]);
  const known = /const MODELS = \{([^}]+)\}/.exec(read('js/main.js'))[1];
  for (const [p] of picks) assert.match(known, new RegExp(`\\b${p}: '`));
});

test('the Shadows toggle exists, and until touched is on with the Photorealistic players only', () => {
  assert.match(read('index.html'), /<button data-shadows aria-pressed="false">Shadows</);
  const js = read('js/main.js');
  assert.match(js, /const shadowsOn = \(\) => \(shadows === null \? models3d === 'real' : shadows\);/);
  assert.match(js, /querySelectorAll\('\[data-shadows\]'\)\.forEach\(\(b\) => b\.addEventListener\('click'/);
});

test('the Photorealistic models are there, and kept for offline once fetched', () => {
  const js = read('js/people3d.js'), lazy = new RegExp(/const LAZY = \/(.+)\/;/.exec(read('sw.js'))[1]);
  const files = [...js.matchAll(/'([\w-]+\.(?:jpg|png))'/g)].map((m) => m[1]).concat('philosopher.glb', 'octopus.glb');
  assert.equal(files.length, 5);
  for (const f of files) {
    const b = fs.readFileSync(path.join(root, 'models/players', f));
    assert.ok(b.length > 1000);
    if (/glb$/.test(f)) assert.equal(b.toString('latin1', 0, 4), 'glTF');
    assert.match(`/models/players/${f}`, lazy);
  }
  for (const f of ['cars.glb', ...['sedan', 'hatch', 'suv'].flatMap((k) => [`${k}.jpg`, `${k}_mat.png`])]) {
    assert.ok(fs.statSync(path.join(root, 'models/cars', f)).size > 1000);
    assert.match(`/models/cars/${f}`, lazy);
  }
  for (const f of ['people3d', 'rig3d', 'real3d', 'cars3d', 'chars3d', 'render3d']) assert.match(`/js/${f}.js`, lazy);
});
