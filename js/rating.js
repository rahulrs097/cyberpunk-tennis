// A hidden online skill rating, Elo style, kept on this phone (Rahul,
// 2026-12-22: "if we ever go big and need matchmaking, we might be able to
// use that"). Nothing shows it yet. Only Quick matches count: friends with a
// room code play for fun, and could farm it with two phones.
//
// Each phone sends its own number to the other at the start of a quick match
// and works out its own new number at the end, so no server keeps anything.
// The flip side is that a phone could send a made-up number: if matchmaking
// ever uses it, the relay will have to keep (and check) the ratings instead.
(function () {
  const CT = (window.CT = window.CT || {});

  const KEY = 'ct.rating';
  const START = 1200, MIN = 100, MAX = 3000;
  // new players move fast until their number settles
  const K_NEW = 40, K = 20, NEW_GAMES = 20;

  const fresh = () => ({ r: START, n: 0, w: 0 });

  // What another phone says its rating is: a number in range and a count of
  // rated matches, or null (an old build, or nonsense).
  function clean(x) {
    if (!x || typeof x !== 'object') return null;
    const r = Number(x.r), n = Number(x.n);
    if (!Number.isFinite(r) || r < MIN || r > MAX) return null;
    if (!Number.isInteger(n) || n < 0 || n > 1e6) return null;
    return { r: Math.round(r), n };
  }

  // The chance a player rated `a` beats one rated `b`.
  const expected = (a, b) => 1 / (1 + Math.pow(10, (b - a) / 400));

  // A rating after a result: score 1 for a win, 0 for a loss.
  function update(me, opp, score) {
    const k = me.n < NEW_GAMES ? K_NEW : K;
    const r = Math.max(MIN, Math.min(MAX, Math.round(me.r + k * (score - expected(me.r, opp)))));
    return { r, n: me.n + 1, w: me.w + (score ? 1 : 0) };
  }

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      const c = s && clean(s);
      if (c) return { r: c.r, n: c.n, w: Number.isInteger(s.w) && s.w >= 0 && s.w <= c.n ? s.w : 0, pending: clean(s.pending) ? Math.round(s.pending.r) : null };
    } catch (e) { /* storage is optional */ }
    return { ...fresh(), pending: null };
  }
  function save(s) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ r: s.r, n: s.n, w: s.w, ...(s.pending != null ? { pending: { r: s.pending, n: 0 } } : {}) }));
    } catch (e) { /* storage is optional */ }
  }

  // What goes to the other phone: the number and how many matches it rests on.
  function mine() { const s = load(); return { r: s.r, n: s.n }; }

  // A rated match has begun against a player rated `opp`. It stays noted
  // until it ends, and one still noted when the app next opens counts as
  // lost (settleLeftover), so closing the app part way costs the one who
  // closed it.
  function begin(opp) {
    const s = load();
    s.pending = opp;
    save(s);
  }

  // The match is over: score 1 (won), 0 (lost), or null (it doesn't count,
  // say the link dropped and nobody can tell whose fault it was). Returns the
  // new rating, or null if no rated match was going on.
  function settle(score) {
    const s = load();
    if (s.pending == null) return null;
    const next = score == null ? s : { ...s, ...update(s, s.pending, score) };
    next.pending = null;
    save(next);
    return { r: next.r, n: next.n };
  }

  // On start-up: a rated match left from last time was never finished.
  function settleLeftover() { return settle(0); }

  CT.Rating = { clean, expected, update, load, mine, begin, settle, settleLeftover, START, MIN, MAX };
})();
