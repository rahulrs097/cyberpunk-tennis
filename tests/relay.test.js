// The online relay (server/relay.js) against a stand-in for Cloudflare's
// Durable Object state and WebSockets. Run with `npm test`.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class FakeSocket {
  accept() { this.accepted = true; }
  close(code) { this.closedWith = code; }
  send(m) { (this.sent = this.sent || []).push(m); }
}

// relay.js is a Worker module; run it as a script with its exports collected
function loadRelay() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'relay.js'), 'utf8')
    .replace('export default', 'exports.default =')
    .replace('export class Room', 'exports.Room = class Room');
  const sandbox = {
    exports: {}, URL, Date, crypto: globalThis.crypto,
    WebSocketPair: function () { const a = new FakeSocket(), b = new FakeSocket(); a.peer = b; return { 0: a, 1: b }; },
    Response: class { constructor(body, init) { this.body = body; Object.assign(this, init); } },
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'relay.js' });
  return sandbox.exports;
}

// A room, and a way to connect a phone to it: returns the room's end of
// the socket, or the refusal code.
// A stand-in for a Durable Object's storage (just what the relay uses).
function fakeStorage() {
  const kv = new Map();
  return {
    kv, alarm: null,
    async put(k, v) { kv.set(k, v); },
    async delete(k) { kv.delete(k); },
    async list({ prefix }) { return new Map([...kv].filter(([k]) => k.startsWith(prefix))); },
    async setAlarm(t) { this.alarm = t; },
    async deleteAlarm() { this.alarm = null; },
  };
}

// name: the object's name, env: the Worker's bindings (see makeRooms)
function makeRoom(name = 'ABCD', env, Room = loadRelay().Room) {
  const socks = [];
  const room = new Room({
    id: { toString: () => Buffer.from(name).toString('hex') },
    storage: fakeStorage(),
    acceptWebSocket(ws, tags) { ws.tags = tags; socks.push(ws); },
    getWebSockets(tag) { return socks.filter((w) => w.closedWith === undefined && w.tags.includes(tag)); },
    getTags(ws) { return ws.tags; },
  }, env);
  const join = async (role, id) => {
    const res = await room.fetch({ url: `https://relay/room/ABCD?role=${role}&id=${id}` });
    assert.equal(res.status, 101);
    const end = res.webSocket.peer;
    return end.closedWith === 4001 ? 'full' : end;
  };
  const seek = async (id) => {
    const res = await room.fetch({ url: `https://relay/quick?id=${id}` });
    assert.equal(res.status, 101);
    return res.webSocket.peer;
  };
  const here = async () => {
    const res = await room.fetch({ url: 'https://relay/online' });
    assert.equal(res.status, 101);
    return res.webSocket.peer;
  };
  return { room, join, seek, here };
}

// Rooms that can reach each other, as the Worker's ROOMS binding does.
function makeRooms() {
  const { Room } = loadRelay();
  const all = new Map();
  const env = {
    ROOMS: {
      idFromName: (n) => n,
      get: (n) => ({ fetch: (u) => all.get(n).room.fetch({ url: u }) }),
    },
  };
  return (name) => {
    if (!all.has(name)) all.set(name, makeRoom(name, env, Room));
    return all.get(name);
  };
}


test('relay: the room answers a ?ping echo itself and passes on everything else', async () => {
  const { room, join } = makeRoom();
  const host = await join('host', 'hostphone');
  const guest = await join('guest', 'guestphone');
  const echo = JSON.stringify({ t: 'echo', at: 12.5 });
  room.webSocketMessage(guest, echo);
  room.webSocketMessage(guest, 'hi');
  assert.deepEqual(guest.sent, [echo], 'back to the phone that sent it');
  assert.deepEqual(host.sent, ['hi'], 'and not on to the other phone');
});

test('relay: /where names the data centre that took the request', async () => {
  const res = await loadRelay().default.fetch({ url: 'https://relay/where', cf: { colo: 'BOM' }, headers: new Map() }, {});
  assert.deepEqual(JSON.parse(res.body), { colo: 'BOM' });
});

test('relay: a third phone with the room code is turned away, and the guest stays', async () => {
  const { room, join } = makeRoom();
  const host = await join('host', 'hostphone');
  const guest = await join('guest', 'guestphone');
  assert.equal(await join('guest', 'otherphone'), 'full');
  assert.equal(await join('host', 'otherphone'), 'full');
  room.webSocketMessage(host, 'hi');
  assert.deepEqual(guest.sent, ['hi'], 'the match carries on between the two');
  assert.equal(guest.closedWith, undefined);
});

test('relay: the same phone can take its place again after a dropped connection', async () => {
  const { room, join } = makeRoom();
  const host = await join('host', 'hostphone');
  const first = await join('guest', 'guestphone');
  const again = await join('guest', 'guestphone');
  assert.equal(first.closedWith, 4000, 'the old socket is replaced');
  room.webSocketMessage(host, 'hi');
  assert.deepEqual(again.sent, ['hi']);
  // once the guest has gone, someone else can join
  again.close(1000);
  assert.notEqual(await join('guest', 'otherphone'), 'full');
});

test('relay: /version answers with the live deployment id, never cached', async () => {
  const worker = loadRelay().default;
  const res = await worker.fetch({ url: 'https://relay/version', headers: { get: () => null } }, { CF_VERSION_METADATA: { id: 'abc-123' } });
  assert.equal(JSON.parse(res.body).v, 'abc-123');
  assert.equal(res.headers['cache-control'], 'no-store');
});

test('quick match: two phones in the queue are given the same new room, one hosting', async () => {
  const { seek } = makeRoom();
  const a = await seek('phoneA');
  assert.equal(a.sent, undefined, 'alone, it waits');
  assert.equal(a.closedWith, undefined);
  const b = await seek('phoneB');
  const ma = JSON.parse(a.sent[0]), mb = JSON.parse(b.sent[0]);
  assert.equal(ma.t, 'match');
  assert.match(ma.code, /^[A-HJ-NP-Z]{4}$/);
  assert.equal(mb.code, ma.code);
  assert.equal(ma.role, 'host', 'the one who waited longest hosts');
  assert.equal(mb.role, 'guest');
  assert.equal(a.closedWith, 1000);
  assert.equal(b.closedWith, 1000);
});

test('quick match: a phone is never matched with itself, and pairs are taken in turn', async () => {
  const { seek } = makeRoom();
  const first = await seek('phoneA');
  const again = await seek('phoneA');   // a second tab, or a reconnect
  assert.equal(first.closedWith, 4000);
  assert.equal(again.sent, undefined);
  const b = await seek('phoneB');
  assert.equal(JSON.parse(again.sent[0]).role, 'host');
  assert.equal(JSON.parse(b.sent[0]).role, 'guest');
  const c = await seek('phoneC');
  assert.equal(c.sent, undefined, 'the next phone waits for its own opponent');
});

test('players online: each open game counts, and so does the queue', async () => {
  const { room, seek, here } = makeRoom();
  const last = (ws) => JSON.parse(ws.sent[ws.sent.length - 1]);
  const a = await here();
  assert.deepEqual(last(a), { t: 'online', n: 1, looking: 0, games: 0 }, 'answered on connecting');
  assert.deepEqual([...a.tags], ['here'], 'no id is kept');
  const b = await here();
  assert.deepEqual(last(b), { t: 'online', n: 2, looking: 0, games: 0 });
  await seek('phoneB');
  const sent = a.sent.length;
  await room.webSocketMessage(a, '{"t":"count"}');
  assert.deepEqual(last(a), { t: 'online', n: 2, looking: 1, games: 0 });
  await room.webSocketMessage(a, '{"t":"count"}');
  assert.equal(a.sent.length, sent + 1, 'asked again at once, it waits a few seconds');
  b.closedWith = 1000;   // B shuts the game
  const c = await here();
  assert.deepEqual(last(c), { t: 'online', n: 2, looking: 1, games: 0 }, 'A and C');
  await room.webSocketMessage(c, '{"t":"hello"}');
  assert.equal(c.sent.length, 1, 'anything else gets nothing');
  // older builds in the queue, with no /online socket, still count
  a.closedWith = c.closedWith = 1000;
  const d = await here();
  assert.deepEqual(last(d), { t: 'online', n: 1, looking: 1, games: 0 });
});

test('players online: rooms with a match on are counted as games', async () => {
  const rooms = makeRooms();
  const quick = rooms('~quick');
  const last = (ws) => JSON.parse(ws.sent[ws.sent.length - 1]);
  const watcher = await quick.here();
  const room = rooms('ABCD');
  const host = await room.join('host', 'h');
  const count = async () => { watcher.sent.length = 0; quick.room.rates = new WeakMap(); await quick.room.webSocketMessage(watcher, '{"t":"count"}'); return last(watcher); };
  assert.equal((await count()).games, 0, 'a host alone is not a game');
  const guest = await room.join('guest', 'g');
  assert.deepEqual(await count(), { t: 'online', n: 2, looking: 0, games: 1 }, 'both players count, even without /online sockets');
  assert.ok(room.room.state.storage.alarm, 'the room will say so again later');
  await room.join('guest', 'g');   // the guest reconnecting
  await room.room.webSocketClose(guest, 4000);
  assert.equal((await count()).games, 1, 'a replaced socket is not a match ending');
  // the room goes quiet without a word: dropped after GAME_FRESH...
  const [key] = [...quick.room.state.storage.kv.keys()];
  quick.room.state.storage.kv.set(key, Date.now() - 11 * 60 * 1000);
  assert.equal((await count()).games, 0);
  // ...and back on its next alarm
  await room.room.alarm();
  assert.equal((await count()).games, 1);
  host.closedWith = 1000;
  await room.room.webSocketClose(host, 1000);
  assert.equal((await count()).games, 0, 'one player left: over');
  assert.equal(room.room.state.storage.alarm, null);
});

test('players online: the Worker sends /online to the queue', async () => {
  const relay = loadRelay();
  let to = null;
  const env = { ROOMS: { idFromName: (n) => n, get: (n) => ({ fetch: () => { to = n; return 'ok'; } }) } };
  const res = await relay.default.fetch({ url: 'https://relay/online', headers: { get: () => 'websocket' } }, env);
  assert.equal(res, 'ok');
  assert.equal(to, '~quick');
});

// js/net.js is a browser script; run it with just enough of a page around it
function loadNet() {
  const store = {};
  const sandbox = {
    location: { search: '', hostname: 'localhost', host: 'localhost' },
    localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } },
    performance: { now: () => 0 }, setTimeout, clearTimeout, Math,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'net.js'), 'utf8'), sandbox, { filename: 'net.js' });
  return sandbox.CT.Net;
}

test('profiles: only a short clean name and a small PNG or JPEG picture get through', () => {
  const { cleanProfile } = loadNet();
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.deepEqual({ ...cleanProfile({ name: '  Neon\n  Rahul  ', pic: png }) }, { name: 'Neon Rahul', pic: png });
  assert.equal(cleanProfile({ name: 'A'.repeat(40) }).name.length, 16);
  const jpg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  assert.equal(cleanProfile({ pic: jpg }).pic, jpg, 'the 96x96 JPEG pictures');
  assert.equal(cleanProfile({ pic: 'javascript:alert(1)' }).pic, '');
  assert.equal(cleanProfile({ pic: 'data:image/svg+xml;base64,PHN2Zz4=' }).pic, '', 'no SVG');
  assert.equal(cleanProfile({ pic: 'data:image/png;base64,' + 'A'.repeat(20000) }).pic, '', 'too big');
  assert.deepEqual({ ...cleanProfile(null) }, { name: '', pic: '' });
  assert.deepEqual({ ...cleanProfile({ name: 7, pic: {} }) }, { name: '', pic: '' });
});

test('relay: a socket flooding the room is cut down to the limit, then closed', async () => {
  const { room, join } = makeRoom();
  const host = await join('host', 'hostphone');
  const guest = await join('guest', 'guestphone');
  const realNow = Date.now;
  try {
    let t = 1000000;
    Date.now = () => t;
    // a normal second: everything gets through
    for (let i = 0; i < 40; i++) room.webSocketMessage(guest, '{"t":"in"}');
    assert.equal(host.sent.length, 40);
    // floods: only the limit gets through each second, and it is closed in the end
    for (let sec = 0; sec < 6 && guest.closedWith === undefined; sec++) {
      t += 1000;
      const before = host.sent.length;
      for (let i = 0; i < 1000; i++) room.webSocketMessage(guest, '{"t":"in"}');
      assert.ok(host.sent.length - before <= 120, 'passed on ' + (host.sent.length - before));
    }
    assert.equal(guest.closedWith, 4008);
    // the host was never affected
    room.webSocketMessage(host, '{"t":"st"}');
    assert.equal(host.closedWith, undefined);
  } finally { Date.now = realNow; }
});
