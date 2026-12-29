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

test('3D players and Shadows are on unless switched off', () => {
  const html = read('index.html'), js = read('js/main.js');
  assert.match(html, /<button data-models aria-pressed="true">3D players</);
  assert.match(html, /<button data-shadows aria-pressed="true">Shadows</);
  assert.match(js, /models3d = localStorage\.getItem\('ct\.chars3d'\) !== '0';/);
  assert.match(js, /shadowsOn = localStorage\.getItem\('ct\.shadows'\) !== '0';/);
  // (on Auto, the switch only shows what Auto graphics chose)
  assert.match(js, /if \(!auto\) renderer\.lampShadows = shadowsOn;/);
  assert.match(js, /renderer\.onAuto = showShadows;/);
  for (const k of ['models', 'shadows']) assert.match(js, new RegExp(`querySelectorAll\\('\\[data-${k}\\]'\\)\\.forEach\\(\\(b\\) => b\\.addEventListener\\('click'`));
});

test('the 3D players and cars are there, and kept for offline once fetched', () => {
  const js = read('js/people3d.js'), lazy = new RegExp(/const LAZY = \/(.+)\/;/.exec(read('sw.js'))[1]);
  const files = [...js.matchAll(/'([\w-]+\.(?:jpg|png))'/g)].map((m) => m[1]).concat(['philosopher', 'octopus'].flatMap((k) => [`${k}.glb`, `${k}_light.glb`]));
  assert.equal(files.length, 7);
  for (const f of files) {
    const b = fs.readFileSync(path.join(root, 'models/players', f));
    assert.ok(b.length > 1000);
    if (/glb$/.test(f)) assert.equal(b.toString('latin1', 0, 4), 'glTF');
    assert.match(`/models/players/${f}`, lazy);
  }
  const kinds = [.../const KINDS = \[([^\]]+)\]/.exec(read('js/cars3d.js'))[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.equal(kinds.length, 7);
  for (const f of ['cars.glb', ...kinds.flatMap((k) => [`${k}.jpg`, `${k}_mat.png`, `${k}_small.jpg`, `${k}_mat_small.png`])]) {
    assert.ok(fs.statSync(path.join(root, 'models/cars', f)).size > 1000);
    assert.match(`/models/cars/${f}`, lazy);
  }
  for (const f of ['people3d', 'real3d', 'cars3d', 'glow3d', 'mirror3d', 'render3d']) assert.match(`/js/${f}.js`, lazy);
});

test('Concrete 3D has its own daytime scenery, lit by the same sun as the players', () => {
  const lazy = new RegExp(/const LAZY = \/(.+)\/;/.exec(read('sw.js'))[1]);
  for (const f of ['ground.jpg', 'ground_2k.jpg', 'props.jpg', 'props_2k.jpg', 'props.glb', 'skyline.jpg']) {
    assert.ok(fs.statSync(path.join(root, 'models/day', f)).size > 1000);
    assert.match(`/models/day/${f}`, lazy);
  }
  // the bake, the city's picture and the live shading must agree on where the sun is
  const [, el, az] = /const DAY = \{ el: (-?\d+), az: (-?\d+),/.exec(read('js/real3d.js'));
  for (const f of ['day.py', 'skyline_day.py']) assert.match(read('tools/rooftop-bake/' + f), new RegExp(`^SUN_EL, SUN_AZ = ${el}, ${az}\\b`, 'm'));
  const [, lat0, lat1] = /^LAT0, LAT1 = (-?\d+), (-?\d+)/m.exec(read('tools/rooftop-bake/skyline_day.py'));
  assert.match(read('js/render3d.js'), new RegExp(`DAY_BAND = \\[${lat0}, ${lat1 - lat0},`));
});

test('a broken pixel never reaches the glow', () => {
  // (glow3d.js rewrites this line of three.js's shader: if an update of
  // three.js words it differently, the guard would quietly do nothing)
  const at = /at = '(vec4 texel = [^']+)'/.exec(read('js/glow3d.js'))[1];
  assert.equal(read('vendor/three/addons/shaders/LuminosityHighPassShader.js').split(at).length, 2);
  assert.match(read('js/glow3d.js'), /super\([^\n]+\n\s*glowGuard\(this, /);
});

test('Record a clip films the court and the whole mix, and saves when the match is left', () => {
  const html = read('index.html'), js = read('js/main.js');
  assert.match(html, /<button class="rec-btn" id="recBtn" aria-label="Record a clip" hidden><i><\/i><span>Record<\/span><\/button>/);
  assert.match(html, /<button data-show="recbtn" aria-pressed="false">Record button/, 'it can be shown in Settings');
  assert.match(js, /cyberpunk: \{[^}]*recbtn: false \}/, 'Record is off by default, in the Cyberpunk preset too');
  assert.match(html, /<button data-show="cambtn" aria-pressed="true">Camera button/, 'so can 1P/3P');
  assert.match(html, /<div class="hud-row">\s*<button class="hud-btn" id="camBtn"[^>]*>1P<\/button>\s*<button class="rec-btn" id="recBtn"/, '1P/3P and Record sit in a row under the scoreboard');
  assert.match(js, /zen: \{[^}]*cambtn: false, recbtn: false \}/, 'Zen leaves only pause on screen');
  assert.match(js, /feet: !hidden\('feet'\)/, 'the position ring has its own switch');
  assert.ok(!/body\.noboard[^{]*#camBtn/.test(html), 'Scoreboard off keeps the 1P/3P button');
  for (const t of ['play', 'hud', 'display', 'sound', 'more']) assert.match(html, new RegExp('data-stab="' + t + '"[\\s\\S]*data-spage="' + t + '"'), 'Settings tab ' + t);
  assert.match(js, /copy\.captureStream\(0\)/);
  assert.match(js, /const d3 = renderer\.shown3d && renderer\.three && renderer\.three\.canvas;\n    cx\.drawImage\(d3 \|\| \(renderer\.shown === 'pen' \? renderer\.pen\.canvas : \$\('court'\)\)/, 'what is filmed is the canvas that shows: the 3D view, the flat court from the graphics chip, or the 2D canvas');
  assert.match(js, /Math\.floor\(cw \* fit \/ 16\) \* 16/, 'a size phone video encoders take');
  assert.match(js, /mixOut\.connect\(dest\)/, 'everything heard, from just before the speaker');
  assert.match(js, /if \(typeof note !== 'string'\) note = '';\n    stopRec\(\);/, 'leaving for the menu saves the clip');
  assert.match(js, /holdRec\(v\);/, 'a paused game is not filmed');
  // saved as a normal file with its length and index (YouTube refused the recorder's own)
  assert.match(js, /import\('\.\.\/vendor\/mediabunny\/mediabunny\.min\.mjs'\)/);
  assert.ok(fs.existsSync(path.join(root, 'vendor/mediabunny/mediabunny.min.mjs')));
});

test('Settings > About has Credits, with the motion dataset\'s own line and the licences it links to', () => {
  const html = read('index.html');
  assert.match(html, /id="newsBtn"[\s\S]*id="creditsBtn"[\s\S]*href="privacy.html"/, 'Credits sits under What\'s new');
  const credits = /<div class="overlay" id="credits"[\s\S]*?id="creditsClose"/.exec(html)[0];
  // (3DTennisDS's terms ask for exactly this, wherever its motion is used)
  assert.ok(credits.replace(/<[^>]+>/g, '').includes('The used tennis motion capture dataset was obtained from https://tennisdb.cs.pollub.pl at the Lublin University of Technology.'));
  for (const [, f] of credits.matchAll(/href="((?:vendor|fonts)\/[^"]+)"/g)) assert.ok(fs.existsSync(path.join(root, f)), `${f} is linked from Credits`);
});

test("Settings' Ball row shows the balls themselves, each with a name for screen readers", () => {
  const row = /<div class="srow balls">[\s\S]*?<\/div>/.exec(read('index.html'))[0];
  const picks = [...row.matchAll(/<button data-ball-look="(\w+)"[^>]*aria-label="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)];
  assert.deepEqual(picks.map((m) => m[1]), ['real', 'red', 'neon']);
  for (const [, look, , inside] of picks) assert.match(inside, /^<svg [\s\S]*<\/svg>$/, `${look}: a picture and no words`);
  // main.js has to know every look that can be saved
  for (const look of ['real', 'red']) assert.ok(read('js/main.js').includes(`v === '${look}'`), `a saved '${look}' ball is lost on the next visit`);
});
