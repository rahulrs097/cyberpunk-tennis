// Relay for online matches: a Cloudflare Worker with one Durable Object per
// room code. It holds at most one host and one guest socket and passes every
// message from one to the other unchanged. The game itself runs on the
// host's phone; this only forwards.
//
// GET /version answers { v: <this deployment's id> }.
// GET /where answers { colo: <the Cloudflare data centre that took the
// request> }, for the ?ping readout.
//
// Clients connect to wss://<worker>/room/<CODE>?role=host|guest&id=<phone>,
// where id is a random id each phone keeps.
//
// Quick match: wss://<worker>/quick?id=<phone> puts a phone in the queue (one
// more Durable Object of the same class, under a name no room code can have).
// As soon as two different phones are waiting, the queue makes up a room
// code, tells the one that waited longest { t: 'match', code, role: 'host' }
// and the other the same with role 'guest', and closes both. They then meet
// in that room exactly as if they had swapped the code themselves.
//
// Players online: while the game is open and on screen it holds one more
// socket to the queue's Durable Object, wss://<worker>/online, with no id
// or anything else about the phone. Sending it { t: 'count' } gets back
// { t: 'online', n, looking, games }: how many copies of the game are open
// right now, how many phones are in the quick-match queue, and how many
// online matches are on (rooms with both phones in them). It's answered at
// once on connecting too. A phone stops counting the moment its socket
// closes.
//
// Each room tells the queue's object when its second phone arrives, again
// every GAME_EVERY while both are there (an alarm, since a match on a
// direct link sends nothing through the relay), and when one leaves. The
// queue keeps only the room's internal id and that time, and counts the
// rooms heard from within GAME_FRESH, so a room that went quiet without
// saying so drops out by itself. Nothing about the players is kept.
//
// Every other path is the game itself, served from the static files.

const QUEUE = '~quick';
// the room-code letters (no I or O), as in js/net.js
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
// most messages one socket may send in a second, and how many seconds in a
// row it may go over before it is closed
const RATE = 120, RATE_STRIKES = 3;
// a room with a match on says so every GAME_EVERY ms, and is counted for
// GAME_FRESH ms after it last did
const GAME_EVERY = 4 * 60 * 1000, GAME_FRESH = 10 * 60 * 1000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // which build is live, so an open (installed) game knows to reload
    if (url.pathname === '/version') {
      const v = env.CF_VERSION_METADATA ? env.CF_VERSION_METADATA.id : '';
      return new Response(JSON.stringify({ v }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/where') {
      return new Response(JSON.stringify({ colo: (request.cf && request.cf.colo) || '' }), { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    const quick = url.pathname === '/quick' || url.pathname === '/online';
    const m = url.pathname.match(/^\/room\/([A-Z]{4})$/);
    if (!m && !quick) return env.ASSETS ? env.ASSETS.fetch(request) : new Response('cyberpunk tennis relay');
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    if (quick) return env.ROOMS.get(env.ROOMS.idFromName(QUEUE)).fetch(request);
    const role = url.searchParams.get('role');
    if (role !== 'host' && role !== 'guest') return new Response('Bad role', { status: 400 });
    const room = env.ROOMS.get(env.ROOMS.idFromName(m[1]));
    return room.fetch(request);
  },
};

export class Room {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.rates = new WeakMap();   // ws -> { t, n, over }: messages this second
  }

  async fetch(request) {
    const url = new URL(request.url);
    const params = url.searchParams;
    const role = params.get('role');
    const id = 'id:' + (/^[A-Za-z0-9]{1,32}$/.test(params.get('id') || '') ? params.get('id') : '');
    const pair = new WebSocketPair();
    if (url.pathname === '/quick') return this.seek(pair, id);
    if (url.pathname === '/online') return this.here(pair);
    if (url.pathname === '/game') return this.game(params);
    // One phone a side. The same phone coming back (a dropped connection)
    // takes its old place; anyone else is turned away (4001) while that side
    // is still connected, so a third person with the code can't knock the
    // guest out of a match.
    const old = this.state.getWebSockets(role);
    if (old.some((ws) => this.state.getTags(ws)[1] !== id)) {
      pair[1].accept();
      pair[1].close(4001, 'room full');
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    for (const ws of old) ws.close(4000, 'replaced');
    this.state.acceptWebSocket(pair[1], [role, id]);
    await this.report();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // A room: is a match on (a phone on each side)? Tell the queue's object
  // when that changes, and every GAME_EVERY while it lasts.
  // (gone: a socket that is closing, which may still be listed)
  playing(gone) {
    const side = (role) => this.state.getWebSockets(role).some((ws) => ws !== gone);
    return side('host') && side('guest');
  }
  async report(again, gone) {
    const on = this.playing(gone);
    if (on === this.on && !again) return;
    this.on = on;
    if (!this.env || !this.env.ROOMS) return;
    try {
      const q = this.env.ROOMS.get(this.env.ROOMS.idFromName(QUEUE));
      await q.fetch(`https://relay/game?room=${this.state.id.toString()}&on=${on ? 1 : 0}`);
      if (on) await this.state.storage.setAlarm(Date.now() + GAME_EVERY);
      else await this.state.storage.deleteAlarm();
    } catch (e) { /* missed: the next report puts it right */ }
  }
  async alarm() { await this.report(true); }

  // The queue's object: a room saying it has a match on, or not any more.
  // (kept in storage, so the count survives the object being put to sleep)
  async game(params) {
    const room = params.get('room') || '';
    if (!/^[0-9a-f]{1,64}$/.test(room)) return new Response('Bad room', { status: 400 });
    if (params.get('on') === '1') await this.state.storage.put('game:' + room, Date.now());
    else await this.state.storage.delete('game:' + room);
    return new Response('ok');
  }

  // The quick-match queue. A phone already waiting (a second tab, or a
  // dropped connection) is replaced, so a phone is never matched with itself.
  // Waiting costs nothing: the sockets hibernate until the next phone comes.
  seek(pair, id) {
    for (const ws of this.state.getWebSockets('seek')) {
      if (this.state.getTags(ws)[1] === id) ws.close(4000, 'replaced');
    }
    this.state.acceptWebSocket(pair[1], ['seek', id, String(Date.now())]);
    const waiting = this.state.getWebSockets('seek')
      .sort((a, b) => +this.state.getTags(a)[2] - +this.state.getTags(b)[2]);
    while (waiting.length >= 2) {
      const host = waiting.shift(), guest = waiting.shift();
      let code = '';
      for (const b of crypto.getRandomValues(new Uint8Array(4))) code += ALPHABET[b % ALPHABET.length];
      try {
        host.send(JSON.stringify({ t: 'match', code, role: 'host' }));
        guest.send(JSON.stringify({ t: 'match', code, role: 'guest' }));
      } catch (e) { /* one of them has just gone: both start again */ }
      host.close(1000, 'matched');
      guest.close(1000, 'matched');
    }
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  // A game open on some phone (see /online above).
  async here(pair) {
    this.state.acceptWebSocket(pair[1], ['here']);
    await this.tell(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async online() {
    const n = this.state.getWebSockets('here').length;
    const looking = this.state.getWebSockets('seek').length;
    // (a phone in the queue has a game open, even an older build that
    // doesn't say so)
    const now = Date.now();
    let games = 0;
    for (const [key, at] of await this.state.storage.list({ prefix: 'game:' })) {
      if (now - at < GAME_FRESH) games++;
      else await this.state.storage.delete(key);
    }
    // (both players of a match have the game open, even older builds that
    // don't say so)
    return { n: Math.max(n, looking, 2 * games), looking, games };
  }

  async tell(ws) {
    const c = await this.online();
    try { ws.send(JSON.stringify({ t: 'online', ...c })); } catch (e) { /* gone */ }
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > 16384) return;
    const role = this.state.getTags(ws)[0];
    if (role === 'seek') return;   // nothing to pass on in the queue
    if (role === 'here') {
      // (at most one answer every few seconds, however often it's asked)
      const now = Date.now(), last = this.rates.get(ws) || 0;
      if (message === '{"t":"count"}' && now - last >= 4000) { this.rates.set(ws, now); await this.tell(ws); }
      return;
    }
    // A match sends about 25 messages a second each way. A socket sending
    // far more is dropped down to the limit, and closed if it keeps at it.
    const now = Date.now();
    let r = this.rates.get(ws);
    if (!r || now - r.t >= 1000) { r = { t: now, n: 0, over: r && r.n > RATE ? r.over + 1 : 0 }; this.rates.set(ws, r); }
    if (++r.n > RATE) {
      if (r.over >= RATE_STRIKES) { try { ws.close(4008, 'too many messages'); } catch (e) { /* already closed */ } }
      return;
    }
    // the ?ping readout timing the trip to this room and back
    if (message.startsWith('{"t":"echo"')) { try { ws.send(message); } catch (e) { /* gone */ } return; }
    const other = role === 'host' ? 'guest' : 'host';
    for (const peer of this.state.getWebSockets(other)) {
      try { peer.send(message); } catch (e) { /* peer gone */ }
    }
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code, 'closed'); } catch (e) { /* already closed */ }
    const role = this.state.getTags(ws)[0];
    if (role === 'host' || role === 'guest') await this.report(false, ws);
  }
}
