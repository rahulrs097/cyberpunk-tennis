// The installable app: the manifest, its icons, and the service worker's
// list of files, which has to hold everything the page loads to play offline.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const shell = () => {
  const m = /const SHELL = \[([\s\S]*?)\];/.exec(read('sw.js'));
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
};

test('the service worker caches every script, image and icon the page uses', () => {
  const html = read('index.html');
  const list = shell();
  const used = [
    ...[...html.matchAll(/<script src="([^"]+)"/g)].map((x) => x[1]),
    ...[...html.matchAll(/<link rel="(?:manifest|icon|apple-touch-icon)" href="([^"]+)"/g)].map((x) => x[1]),
  ];
  for (const f of used) assert.ok(list.includes(f), `${f} is not in sw.js SHELL`);
  // (the 3D graphics level's files are cached when first fetched instead: sw.js LAZY)
  const lazy = new RegExp(/const LAZY = \/(.*)\/;/.exec(read('sw.js'))[1]);
  for (const f of fs.readdirSync(path.join(root, 'js'))) assert.ok(list.includes('js/' + f) || lazy.test('/js/' + f), `js/${f} is not in sw.js SHELL`);
  assert.ok(lazy.test('/vendor/three/three.module.min.js') && lazy.test('/vendor/three/addons/postprocessing/Pass.js'), 'three.js is cached for offline 3D');
  assert.ok(lazy.test('/vendor/mediabunny/mediabunny.min.mjs'), 'the clip fixer is kept for offline');
  for (const f of fs.readdirSync(path.join(root, 'img'))) assert.ok(list.includes('img/' + f), `img/${f} is not in sw.js SHELL`);
  for (const f of list) if (f !== './') assert.ok(fs.existsSync(path.join(root, f)), `${f} in sw.js SHELL does not exist`);
});

test('the manifest makes the game installable', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.ok(m.name && m.short_name && m.start_url && m.display);
  const sizes = m.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  for (const i of m.icons) assert.ok(shell().includes(i.src), `${i.src} is not in sw.js SHELL`);
});

test('the privacy policy the Play Store listing links to is there and loads nothing from elsewhere', () => {
  const html = read('privacy.html');
  assert.match(html, /<title>Privacy policy/);
  assert.ok(!/<(?:script|link rel="stylesheet")[^>]+https?:/.test(html), 'privacy.html loads something from another site');
});

test('a new build is downloaded before the reload, with a loader on the menu', () => {
  const sw = read('sw.js'), main = read('js/main.js'), html = read('index.html');
  assert.match(sw, /addEventListener\('message'[\s\S]*t === 'update'/, 'sw.js answers the page\'s update message');
  assert.match(main, /postMessage\(\{ t: 'update'[,}]/, 'main.js asks the service worker to fetch the new build');
  assert.match(main, /if \(!newBuild \|\| !fetched/, 'the page reloads only once the new build is in');
  assert.match(html, /id="update"[^>]*role="status"/, 'the loader is announced');
  assert.match(html, /#update \{[^}]*pointer-events: none/, 'the loader never blocks a touch');
});

test('the app opens from its saved copy and checks for a new build in the background', () => {
  const sw = read('sw.js'), main = read('js/main.js');
  const saved = /async function savedFirst[\s\S]*?\n}/.exec(sw)[0];
  assert.ok(saved.indexOf('cache.match') < saved.indexOf('fetch('), 'the saved copy is used before the network');
  assert.match(sw, /BUILD_KEY, buildResponse\(v\)/, 'the service worker remembers which build it keeps');
  assert.match(main, /fetch\('sw-build'/, 'the page compares the live build with the one it opened');
});

test('assetlinks.json ties the Play app to this site', () => {
  const links = JSON.parse(read('.well-known/assetlinks.json'));
  const t = links[0].target;
  assert.deepStrictEqual(links[0].relation, ['delegate_permission/common.handle_all_urls']);
  assert.strictEqual(t.package_name, 'com.almirahgames.cyberpunktennis');
  for (const f of t.sha256_cert_fingerprints) assert.match(f, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.ok(!/\.well-known/.test(read('.assetsignore')), '.well-known must be served');
});

// ---------------- the service worker, running ----------------
// sw.js on its own, with a made-up cache and network: `site` is what the
// server has ({ path: text }; null: no connection), `stores` the caches this
// phone already holds ({ name: Map of url to Response }).
function worker(site, stores = new Map()) {
  const scope = 'https://game.test/', on = {}, net = { site };
  const urlOf = (r) => new URL(r.url || r, scope).href;
  const cache = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      match: async (r, o) => {
        const bare = (u) => (o && o.ignoreSearch ? u.split('?')[0] : u);
        const k = [...m.keys()].find((u) => bare(u) === bare(urlOf(r)));
        return k && m.get(k).clone();
      },
      put: async (r, res) => { m.set(urlOf(r), res); },
      delete: async (r) => m.delete(urlOf(r)),
      keys: async () => [...m.keys()].map((url) => ({ url })),
    };
  };
  const self = {
    registration: { scope }, location: new URL(scope), clients: { claim: async () => {} }, skipWaiting: async () => {},
    addEventListener: (type, f) => { on[type] = f; },
  };
  vm.runInNewContext(read('sw.js'), {
    self, URL, Response, Headers, Blob, AbortController, setTimeout, clearTimeout,
    caches: { open: async (n) => cache(n), keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n) },
    fetch: async (r) => {
      if (!net.site || net.left-- <= 0) throw new TypeError('no connection');
      const text = net.site[new URL(urlOf(r)).pathname];
      return text === undefined ? new Response('not found', { status: 404 }) : new Response(text);
    },
  });
  // the event's answer (or its work done), as the browser would wait for it
  const fire = async (type, e) => { let done; on[type]({ ...e, waitUntil: (p) => { done = p; }, respondWith: (p) => { done = p; } }); return done; };
  return {
    net, stores,
    start: async () => { await fire('install'); await fire('activate'); },
    open: async (p) => (await fire('fetch', { request: { url: new URL(p, scope).href, method: 'GET', mode: 'navigate' } })).text(),
    update: async (v) => { const said = []; await fire('message', { data: { t: 'update', v }, source: { postMessage: (m) => said.push(m) } }); return said.pop(); },
  };
}
// a server with every file the game keeps, each saying its own name and build
const siteOf = (v, extra = {}) => ({ ...Object.fromEntries(shell().map((p) => ['/' + p.replace('./', ''), `${p} ${v}`])), '/version': JSON.stringify({ v }), ...extra });

test('the privacy policy opens as itself, and every address of the game as the game, offline too', async () => {
  const sw = worker(siteOf('b1'));
  await sw.start();
  for (const site of [siteOf('b1'), null]) {
    sw.net.site = site;
    assert.equal(await sw.open('/privacy.html'), 'privacy.html b1');
    assert.equal(await sw.open('/privacy.html#rules'), 'privacy.html b1');
    for (const p of ['/', '/?ping', '/?local&lag=200', '/index.html']) assert.equal(await sw.open(p), './ b1', p);
  }
  // any other page is fetched, and not kept in the game's place
  sw.net.site = siteOf('b1', { '/privacy': 'the policy' });
  assert.equal(await sw.open('/privacy'), 'the policy');
  assert.equal(await sw.open('/'), './ b1');
});

test('a new service worker brings along the 3D files and ads the phone had, but not ones that are gone', async () => {
  const three = '/vendor/three/three.module.min.js', old = new Map();
  for (const p of ['/', '/js/main.js', three, '/models/old/gone.glb', '/ads/01-gone.png', '/ads/02-cafe.png']) old.set('https://game.test' + p, new Response('old ' + p));
  const sw = worker(siteOf('b2', { [three]: 'three b2', '/ads/02-cafe.png': 'cafe b2' }), new Map([['ct-0', old]]));
  await sw.start();
  assert.equal(sw.stores.size, 1, 'the old copy is thrown away');
  const kept = [...sw.stores.values()][0], text = async (p) => (kept.has('https://game.test' + p) ? kept.get('https://game.test' + p).clone().text() : null);
  assert.deepEqual([await text('/'), await text(three), await text('/ads/02-cafe.png')], ['./ b2', 'three b2', 'cafe b2']);
  assert.deepEqual([await text('/models/old/gone.glb'), await text('/ads/01-gone.png')], [null, null]);
});

test('an ad taken down does not stop phones that have seen it from updating', async () => {
  const sw = worker(siteOf('b1', { '/ads/01-garage.png': 'garage' }));
  await sw.start();
  assert.equal(await sw.open('/ads/01-garage.png'), 'garage');
  sw.net.site = siteOf('b2');
  assert.deepEqual({ ...(await sw.update('b2')) }, { t: 'update', p: 1, done: true });
  assert.equal(await sw.open('/'), './ b2');
  // (but a file the game needs still has to be there)
  sw.net.site = siteOf('b3');
  delete sw.net.site['/js/main.js'];
  assert.deepEqual({ ...(await sw.update('b3')) }, { t: 'update', failed: true });
});

test('an update cut off at any file leaves the old build whole, and the next try finishes it', async () => {
  for (let left = 0; left <= shell().length; left += 3) {
    const sw = worker(siteOf('b1'));
    await sw.start();
    sw.net.site = siteOf('b2');
    sw.net.left = left;
    assert.equal((await sw.update('b2')).failed, true, `cut after ${left}`);
    for (const p of shell()) assert.equal(await sw.open(p), `${p} b1`, `${p}, cut after ${left}`);
    assert.equal(JSON.parse(await sw.open('/sw-build')).v, 'b1');
    assert.equal(sw.stores.size, 1, 'the part download is thrown away');
    sw.net.left = undefined;
    assert.equal((await sw.update('b2')).done, true);
    for (const p of shell()) assert.equal(await sw.open(p), `${p} b2`);
  }
});

test('a download the phone killed part way is never opened', async () => {
  const sw = worker(siteOf('b1'));
  await sw.start();
  // (no BUILD_KEY: the worker was stopped before it could tidy up)
  const url = 'https://game.test/', part = 'ct-7 ' + (Date.now() + 1000);
  assert.ok([...sw.stores.keys()][0].startsWith('ct-7 '), 'the VERSION this test names');
  sw.stores.set(part, new Map([[url, new Response('half b2')]]));
  const again = worker(null, sw.stores);   // the worker starts afresh, offline
  assert.equal(await again.open('/'), './ b1');
});

test('two tabs asking for an update share one download, and both hear it is done', async () => {
  const sw = worker(siteOf('b1'));
  await sw.start();
  sw.net.site = siteOf('b2');
  const said = await Promise.all([sw.update('b2'), sw.update('b2')]);
  assert.deepEqual(said.map((m) => m.done), [true, true]);
  assert.equal(sw.stores.size, 1);
});

test('the announcer has a voice clip for every achievement name', () => {
  // (the same file name main.js's voiceUrl makes from the name)
  const names = new Set([...read('js/achievements.js').matchAll(/name: '((?:[^'\\]|\\.)*)'/g)].map((x) => x[1]));
  assert.ok(names.size > 20);
  for (const n of names) {
    const f = `sound/voice/${n.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '')}.mp3`;
    assert.ok(fs.existsSync(path.join(root, f)), `${n}: ${f} is missing`);
  }
});

test('the umpire has every line main.js can ask for', () => {
  const main = read('js/main.js');
  const keys = new Set([...main.matchAll(/umpUrl\('([a-z-]+)'\)/g)].map((x) => x[1]));
  for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (!(a === b && (a === 0 || a === 3))) keys.add(`s-${a}-${b}`);
  for (let i = 0; i <= 20; i++) keys.add(`n-${i}`);
  for (let i = 1; i <= 12; i++) keys.add(`all-${i}`);
  for (const c of ['octopus', 'philosopher']) for (const pre of ['adv', 'game', 'set', 'match', 'name']) keys.add(`${pre}-${c}`);
  for (const k of ['game', 'set', 'match']) keys.add(k);
  for (const k of keys) assert.ok(fs.existsSync(path.join(root, `sound/voice/umpire/${k}.mp3`)), `umpire line ${k} is missing`);
});
