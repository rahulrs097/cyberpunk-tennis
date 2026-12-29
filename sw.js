// Service worker: keeps the game playable with no connection (the CPU,
// the tutorial), so it can be installed as an app. Online matches still
// need the network; the relay's WebSockets never come through here.
//
// Saved copy first (Rahul, 2026-12-13: "since everything is downloaded it
// should run snappy"): the game opens from the files kept here, with no
// wait on the network, and the network is only asked for a file that
// isn't kept yet. New builds come in the background: the page asks the
// server which build is live (main.js checkBuild) and compares it with
// the build kept here (BUILD_KEY, answered at sw-build); when they differ
// it asks for `update` below, which downloads the whole new build here
// before the page reloads into it. VERSION only needs a change if the
// list of files below does, to start a clean cache.
//
// Each build is kept whole in a cache of its own, named VERSION and the time
// its download began. BUILD_KEY goes in last, once every file is there, and
// the newest cache that has it is the one the game opens from. So a download
// cut off part way is never opened: the build before it carries on.
const VERSION = 'ct-8';
const SHELL = [
  './',
  'privacy.html',
  'manifest.webmanifest',
  'js/news.js',
  'js/physics.js',
  'js/characters.js',
  'js/match.js',
  'js/game.js',
  'js/input.js',
  'js/achievements.js',
  'js/pen.js',
  'js/render.js',
  'js/scene2d.js',
  'js/music.js',
  'js/net.js',
  'js/rating.js',
  'js/main.js',
  'js/people2d.js',
  'js/rig3d.js',
  'js/strokes.js',
  'js/vec3.js',
  'img/billboard.jpg',
  'fonts/lilita-one-latin-400-normal.woff2',
  'fonts/tektur-latin-500-normal.woff2',
  'fonts/tektur-latin-700-normal.woff2',
  'fonts/tektur-latin-900-normal.woff2',
  'fonts/chakra-petch-latin-400-normal.woff2',
  'fonts/chakra-petch-latin-500-normal.woff2',
  'fonts/chakra-petch-latin-600-normal.woff2',
  'sound/net-1.wav',
  'sound/net-2.wav',
  'sound/hit-1.wav', 'sound/hit-2.wav', 'sound/hit-3.wav', 'sound/hit-4.wav',
  'sound/serve-1.wav', 'sound/serve-2.wav', 'sound/serve-3.wav',
  'sound/slice-1.wav', 'sound/slice-2.wav', 'sound/slice-3.wav',
  'sound/bounce-1.wav', 'sound/bounce-2.wav', 'sound/bounce-3.wav',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];
// the game itself
const HOME = new URL('./', self.registration.scope).href;
const SHELL_URLS = new Set(SHELL.map((p) => new URL(p, self.registration.scope).href));
// The 3D graphics level's files: not fetched at install (most never use
// them), but kept once they have been, so 3D works offline after that.
const LAZY = /\/(js\/(render3d|people3d|real3d|cars3d|glow3d|mirror3d|day3d)\.js|vendor\/three\/.+\.js|vendor\/mediabunny\/.+\.mjs|models\/.+|sound\/(thunder-.+|rain-loop|voice\/[a-z-]+)\.mp3)$/;

self.addEventListener('install', (e) => {
  e.waitUntil(download().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const name = await liveName();
    for (const key of await caches.keys()) if (key !== name) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.includes('/room/') || url.pathname.endsWith('/sw.js')) return;
    if (url.pathname.endsWith('/version') || url.pathname.endsWith('/where')) return;
    if (req.url.split('?')[0] === BUILD_KEY) { e.respondWith(keptBuild()); return; }
    e.respondWith(savedFirst(req));
  }
});

async function savedFirst(req) {
  const cache = await liveCache();
  // The game is one page whatever its query (?ping, ?lag=200). Every other
  // address is itself: opening the privacy policy used to open the game.
  const url = stripSearch(req.url);
  const key = url === HOME || url === HOME + 'index.html' ? HOME : req;
  const hit = cache && await cache.match(key, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req, { cache: 'no-cache' });
  if (cache && res.ok && (key === HOME || SHELL_URLS.has(url) || LAZY.test(new URL(url).pathname) || isAd(url))) await cache.put(key, res.clone());
  return res;
}

// The build the kept files are, as /version named it when they came in.
const BUILD_KEY = new URL('sw-build', self.registration.scope).href;
const buildResponse = (v) => new Response(JSON.stringify({ v }), { headers: { 'content-type': 'application/json' } });
async function keptBuild() {
  const cache = await liveCache();
  // ('none' matches no live build, so the page asks for the download)
  return cache ? cache.match(BUILD_KEY) : buildResponse('none');
}

// The cache the game opens from: the newest whole build, or none.
let live = null;   // its name, once looked up
const bornAt = (name) => (name.startsWith(VERSION + ' ') ? +name.slice(VERSION.length + 1) : 0);
async function liveName() {
  if (live) return live;
  const mine = (await caches.keys()).filter(bornAt).sort((a, b) => bornAt(b) - bornAt(a));
  for (const name of mine) if (await (await caches.open(name)).match(BUILD_KEY)) return (live = name);
  return null;
}
async function liveCache() {
  const name = await liveName();
  return name && caches.open(name);
}

async function liveBuild() {
  try {
    const res = await fetch(new URL('version', self.registration.scope), { cache: 'no-store' });
    return res.ok ? (await res.json()).v || null : null;
  } catch (e) { return null; }
}

// A new build is live (the page asks: main.js checkBuild). Fetch every file
// afresh, the page's own and the 3D files this phone has used (so 3D still
// matches the rest offline), telling the page how far it has got. The page
// reloads only once all of it is in, so the new build opens at once and
// works offline. Any file failing (the connection gone) stops it, and the
// old build carries on as it was.
self.addEventListener('message', (e) => {
  if (e.data && e.data.t === 'update') e.waitUntil(update(e.source));
});

const asking = new Set();   // the pages waiting on it (two tabs share one download)
let updating = null;
function update(client) {
  if (client) asking.add(client);
  const say = (m) => { for (const c of asking) c.postMessage(Object.assign({ t: 'update' }, m)); };
  if (!updating) {
    updating = download((p) => say({ p }))
      .then(() => say({ p: 1, done: true }), () => say({ failed: true }))
      .then(() => { updating = null; asking.clear(); });
  }
  return updating;
}

// Download the live build into a new cache and, once it is whole, switch to
// it. Throws if any file fails, with the build before it untouched.
const STALE = 3600e3;   // ms: a download this old and not finished never will be
async function download(progress) {
  const was = await liveName();
  for (const key of await caches.keys()) if (key !== was && bornAt(key) && Date.now() - bornAt(key) > STALE) await caches.delete(key);
  const name = VERSION + ' ' + Math.max(Date.now(), was ? bornAt(was) + 1 : 0);
  const cache = await caches.open(name);
  try {
    // (which build these files are: asked first, so a release landing
    // half-way through is caught by the next check rather than missed)
    const v = await liveBuild();
    await refresh(cache, was && await caches.open(was), await keptUrls(), progress);
    await cache.put(BUILD_KEY, buildResponse(v));
  } catch (err) {
    await caches.delete(name);
    throw err;
  }
  live = name;
  if (was) await caches.delete(was);
}

// the page's own files, and the 3D files and ads this phone has used (looked
// for in every cache, as a new VERSION has no build yet)
async function keptUrls() {
  const urls = new Set(SHELL_URLS);
  for (const name of await caches.keys()) {
    for (const r of await (await caches.open(name)).keys()) if (LAZY.test(new URL(r.url).pathname) || isAd(r.url)) urls.add(r.url);
  }
  return [...urls];
}

// Fetch these files afresh into the cache, four at a time, telling
// progress(0-1) how far it has got. Throws if any fails, or if nothing at
// all comes for STALL. `old`: the cache of the build before, if there is one.
const STALL = 25e3;   // ms (under the 30 s main.js watchStall waits)
async function refresh(cache, old, urls, progress) {
  // each file weighed by its old copy's size (a guess where there is none)
  // so the bar moves with the bytes: the 3D textures dwarf the scripts
  const weight = await Promise.all(urls.map(async (u) => {
    const hit = old && await old.match(u);
    return Math.max(4e3, (hit && +hit.headers.get('content-length')) || 3e4);
  }));
  const total = weight.reduce((a, b) => a + b, 0), got = weight.map(() => 0);
  let last = 0;
  const tell = (force) => {
    const now = Date.now();
    if (!force && now - last < 100) return;
    last = now;
    if (progress) progress(Math.min(1, got.reduce((a, b) => a + b, 0) / total));
  };
  tell(true);
  let next = 0;
  const stop = new AbortController();
  let timer;
  const heard = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), STALL); };
  const one = async (i) => {
    const res = await fetch(urls[i], { cache: 'no-cache', signal: stop.signal });
    heard();
    // (an ad or a 3D file that the new build no longer has: let it go)
    if (res.status === 404 && !SHELL_URLS.has(urls[i])) { got[i] = weight[i]; return; }
    if (!res.ok) throw new Error(urls[i] + ' ' + res.status);
    const len = +res.headers.get('content-length') || 0, parts = [];
    let n = 0;
    if (res.body) {
      const rd = res.body.getReader();
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        heard();
        parts.push(value); n += value.length;
        got[i] = Math.min(weight[i], weight[i] * n / (len || Math.max(n * 2, weight[i])));
        tell();
      }
    }
    // (the body is already unzipped, so it mustn't still say it's zipped)
    const head = new Headers(res.headers);
    head.delete('content-encoding'); head.delete('content-length');
    await cache.put(urls[i], new Response(new Blob(parts), { status: res.status, statusText: res.statusText, headers: head }));
    got[i] = weight[i];
    tell();
  };
  // four at a time
  heard();
  try {
    await Promise.all([0, 1, 2, 3].map(async () => { while (next < urls.length) await one(next++); }));
  } finally {
    // (one file failing stops the rest too)
    next = urls.length;
    stop.abort();
    clearTimeout(timer);
  }
}

// the billboard's ads (ads/list.json and its pictures), kept once seen so
// they still show offline, and fetched afresh with each new build
function isAd(u) { return new URL(u).pathname.startsWith(new URL('ads/', self.registration.scope).pathname); }

function stripSearch(u) { const x = new URL(u); x.search = ''; x.hash = ''; return x.href; }
