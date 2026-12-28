// Touch input, HUD, sound and the frame loop.
(function () {
  const CT = window.CT;
  const $ = (id) => document.getElementById(id);
  let me = 0;          // the side of the court this phone plays (always drawn at the bottom)
  let net = null;      // online match: { role: 'host' | 'guest', code, link, ... }

  const canvas = $('court');
  const renderer = CT.createRenderer(canvas);
  let game = null;
  let paused = false;
  let humanChar = 'philosopher';
  // the character picked on the menu is kept between visits ('ct.char')
  try { const v = localStorage.getItem('ct.char'); if (CT.CHARACTERS[v]) humanChar = v; } catch (e) { /* storage is optional */ }
  // Your online profile: { name, pic } (see CT.Net.cleanProfile), kept on
  // this phone and sent to the other player when an online match connects.
  let profile = { name: '', pic: '' };
  try { profile = CT.Net.cleanProfile(JSON.parse(localStorage.getItem('ct.profile'))); } catch (e) { /* storage is optional */ }
  // Chill / Club / Pro: ball speed and how well the CPU plays (CT.CPU_LEVELS)
  // (a new player starts on Chill, as the tutorial advises)
  let level = 'chill';
  let pickLevel = () => {};   // set up with the menu's level buttons
  try { const v = localStorage.getItem('ct.level'); if (CT.CPU_LEVELS[v]) level = v; } catch (e) { /* storage is optional */ }
  // the match format against the CPU: 'tb' (a single tiebreak, the default),
  // 'set' or 'bo3' (CT.createMatch). Online matches are always a tiebreak.
  let format = 'tb';
  let pickFormat = () => {};   // set up with the menu's format buttons
  try { const v = localStorage.getItem('ct.format'); if (CT.MATCH_FORMATS.includes(v)) format = v; } catch (e) { /* storage is optional */ }
  // what a format's winner wins ('You win the …')
  const FORMAT_PRIZE = { tb: 'tiebreak', set: 'set', bo3: 'match' };
  const FORMAT_SHORT = { tb: '', set: 'One set', bo3: 'Best of 3' };
  let tut = null;      // the tutorial in progress: { i: lesson index, done: reps passed }
  const SERVE_CLOCK = 20;   // seconds to start a serve in an online match
  let autoMove = true;
  try { const v = localStorage.getItem('ct.autoMove'); if (v !== null) autoMove = v === '1'; } catch (e) { /* storage is optional */ }
  // Music: 'cyber' (the match track), 'zen' (the slow ambient one) or 'off'.
  // (Before 1.4 it was on/off, saved as '1'/'0', and the Zen setting picked
  // the zen track; those saves still count.)
  let oldZen = false;
  try { oldZen = localStorage.getItem('ct.zen') === '1'; } catch (e) { /* storage is optional */ }
  let music = oldZen ? 'zen' : 'cyber';
  try {
    const v = localStorage.getItem('ct.music');
    if (v === '0') music = 'off';
    else if (v === 'cyber' || v === 'zen' || v === 'off') music = v;
  } catch (e) { /* storage is optional */ }
  // Full screen during matches, where the browser supports it for pages
  // (iPhones don't). On iPads Safari can stop a match with a "typing while
  // in full screen" warning; players can switch it off there.
  // Installed to the home screen, the game already opens full screen, so the
  // setting goes and only the screen's turn is managed.
  // The Play Store app (a Trusted Web Activity) opens the page with an
  // android-app:// referrer; it's kept for the session, since a reload drops it.
  const twa = (() => {
    try {
      if (document.referrer.startsWith('android-app://')) sessionStorage.setItem('ct.twa', '1');
      return sessionStorage.getItem('ct.twa') === '1';
    } catch (e) { return document.referrer.startsWith('android-app://'); }
  })();
  const installed = (() => { try { return twa || navigator.standalone === true || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches; } catch (e) { return twa; } })();
  const canFull = !installed && !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
  let fullOn = canFull;
  try { const v = localStorage.getItem('ct.full'); if (v !== null) fullOn = canFull && v === '1'; } catch (e) { /* storage is optional */ }
  // What's on screen in a match (Rahul, 2026-12-24, in place of the old Zen
  // setting): Hints (the hint line, shot chips, messages, ghost finger and
  // landing X), the Scoreboard (off: the score goes up on the billboard), the
  // Timing circle (the rings round the ball and the toss), the Position ring
  // (the glow at each player's feet, its own switch since 2026-12-26), and the 1P/3P and
  // Record buttons under the scoreboard (Rahul 2026-12-26: each its own
  // switch; the scoreboard no longer takes 1P/3P with it). The Style row's
  // Cyberpunk and Zen set all of these and the music at once (Zen: zen
  // music, all off, so only pause is left on screen). Record is off by
  // default and in both presets (Rahul 2026-12-26): turned on, Style shows Custom.
  const shown = { hints: !oldZen, board: !oldZen, ring: !oldZen, feet: !oldZen, cambtn: !oldZen, recbtn: false };
  try {
    for (const k in shown) { const v = localStorage.getItem('ct.' + k); if (v !== null) shown[k] = v === '1'; }
  } catch (e) { /* storage is optional */ }
  const STYLES = {
    cyberpunk: { music: 'cyber', hints: true, board: true, ring: true, feet: true, cambtn: true, recbtn: false },
    zen: { music: 'zen', hints: false, board: false, ring: false, feet: false, cambtn: false, recbtn: false },
  };
  let view = 'chase';  // camera: 'chase' (behind and above) or 'first' (your eyes)
  // (a saved 'vr', from when Cardboard VR was a camera choice, is chase now)
  try { const v = localStorage.getItem('ct.view'); if (v === 'first') view = v; } catch (e) { /* storage is optional */ }
  // the graphics level: Auto, or one picked in Settings (Max: full screen resolution)
  const GFX = { auto: 'auto', smooth: 0, balanced: 1, sharp: 2, max: 'max' };
  let gfx = 'auto';
  try { const v = localStorage.getItem('ct.gfx'); if (v in GFX) gfx = v; } catch (e) { /* storage is optional */ }
  // Theme: the neon Cyberpunk court, the 3D Concrete rooftop, or that rooftop in the rain
  const THEMES = ['cyberpunk', 'concrete', 'rain'];
  // Ball: the neon ball (with its glow and tail) or a real felt one
  // Settings' Storm toggle (Rain 3D): lightning, thunder and clouds that follow the
  // play, and rain that starts after the first winner's thunder. Off: no rain at all.
  let stormOn = true;
  try { stormOn = localStorage.getItem('ct.storm') !== '0'; } catch (e) { /* storage is optional */ }
  // Settings' 3D players (Concrete 3D and Rain 3D): sculpted models lit by the
  // lamps (js/people3d.js), or the drawn cards. On unless switched off
  // ('0'). ?chars=3d / real / flat set it too.
  let models3d = true;
  try {
    const m = /[?&]chars=(3d|real|flat)\b/.exec(location.search);
    if (m) localStorage.setItem('ct.chars3d', m[1] === 'flat' ? '0' : '1');
    models3d = localStorage.getItem('ct.chars3d') !== '0';
  } catch (e) { /* storage is optional */ }
  // Settings' Shadows toggle: the 3D players throw their real shadows from the
  // lamps, or stand on a plain soft one. On unless switched off. (Auto
  // graphics decides for itself, and the switch shows what it chose.)
  let shadowsOn = true;
  try { shadowsOn = localStorage.getItem('ct.shadows') !== '0'; } catch (e) { /* storage is optional */ }
  let ballLook = 'neon';
  try { if (localStorage.getItem('ct.ball') === 'real') ballLook = 'real'; } catch (e) { /* storage is optional */ }
  const THEME_NAME = { cyberpunk: 'Cyberpunk', concrete: 'Concrete 3D', rain: 'Rain 3D' };
  let theme = null;   // (none saved: Rain 3D for a new player, see below)
  try {
    const v = localStorage.getItem('ct.theme');
    if (THEMES.includes(v)) theme = v;
    else if (localStorage.getItem('ct.gfx') === '3d') theme = 'concrete';   // the 3D trial was a graphics level
  } catch (e) { /* storage is optional */ }
  // achievements and stats saved on this phone, and the tracker for the
  // match in progress (none in the tutorial)
  const ach = CT.loadAchievements();
  let tracker = null;
  // the same for your opponent, only for the pause menu's stats table
  let oppTracker = null;
  // New players get a "start here" card for the tutorial on the menu, a
  // ghost finger on their serves and a tip between points. That stops once
  // the tutorial is done or a match is finished ('ct.seen').
  let seen = false;
  try { seen = localStorage.getItem('ct.seen') === '1' || CT.achievementStats(ach, 'all').played > 0 || CT.loadHistory().length > 0; } catch (e) { /* storage is optional */ }
  // new players start on Rain 3D; someone who played before the theme was
  // saved keeps the court they knew
  if (!theme) theme = seen ? 'cyberpunk' : 'rain';
  function markSeen() {
    seen = true;
    try { localStorage.setItem('ct.seen', '1'); } catch (e) { /* storage is optional */ }
  }
  // What's new (CT.NEWS, from CHANGELOG.md): the notes since the version you
  // last looked at ('ct.news') show as a notice on the menu until you open
  // them or start a match. New players never get the notice: everything is
  // new to them. Someone who played before versions began counts as on 1.0.0.
  const verNum = (v) => String(v || '0.0.0').split('.').map(Number);
  const newer = (a, b) => { const x = verNum(a), y = verNum(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
  let newsSeen = null;
  try { newsSeen = localStorage.getItem('ct.news'); } catch (e) { /* storage is optional */ }
  if (!newsSeen) newsSeen = seen ? '1.0.0' : CT.VERSION;
  const freshNews = () => (CT.NEWS || []).filter((r) => newer(r.v, newsSeen) && r.notes.length);
  function markNewsSeen() {
    newsSeen = CT.VERSION;
    try { localStorage.setItem('ct.news', newsSeen); } catch (e) { /* storage is optional */ }
    $('newsNote').hidden = true;
  }
  function newsNote() {
    const fresh = freshNews();
    $('newsNote').hidden = !fresh.length;
    if (!fresh.length) return;
    const notes = fresh.flatMap((r) => r.notes);
    $('newsNoteV').textContent = fresh[0].v;
    $('newsNoteText').textContent = notes[0];
  }
  function showNews() {
    const fresh = new Set(freshNews().map((r) => r.v)), list = $('newsList');
    list.replaceChildren();
    for (const r of CT.NEWS || []) {
      const box = document.createElement('section'), h = document.createElement('h3'), when = document.createElement('small'), ul = document.createElement('ul');
      box.className = 'rel' + (fresh.has(r.v) ? ' fresh' : '');
      h.textContent = r.v;
      when.textContent = new Date(r.date + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      h.append(when);
      for (const n of r.notes) { const li = document.createElement('li'); li.textContent = n; ul.append(li); }
      box.append(h, ul);
      list.append(box);
    }
    markNewsSeen();
    $('news').hidden = false;
    $('news').scrollTop = 0;
  }
  const TIPS = ['Swipe down to slice', 'A short swipe is a drop shot', 'Swipe towards a corner to aim there', 'A slow, long swipe up is a lob',
    'Flick fast for pace. Too hard and it flies long', 'Tap the court to run there yourself', 'At the net, swipe before the ball bounces',
    'The bar under your name is stamina: running and power shots drain it'];
  let tipNo = 0;
  // A match vs the CPU is saved after every point (localStorage 'ct.saved':
  // the players, level, score, legs and achievement progress), so leaving
  // the page or reloading it leaves a Resume button on the menu. It carries
  // on from the next point. Online matches and the tutorial aren't saved.
  const SAVE_KEY = 'ct.saved';
  let canSave = false;     // the match in progress is one that's saved
  let savedLevel = level;  // its CPU level (a resumed match keeps its own)
  let lastFrame = performance.now();
  const FRAME_MS = 1000 / 60;
  let frameDue = 0;
  let msgTimer = 0;
  let shotTimer = 0;

  // ---------------- tutorial ----------------
  // A ball machine on the far side feeds easy balls. Each lesson needs `need`
  // reps that pass `pass(d)` (d: the 'drill' event: ok, text, x/y of the
  // bounce, and the shot the player hit).
  const LESSONS = [
    { title: 'Serve', serve: true, need: 2, hint: 'Tap to toss, then swipe up as the ball tops out in the ring',
      intro: 'Tap to toss the ball, then swipe up when it tops out', pass: (d) => d.ok, swipe: 'up' },
    { title: 'Forehand', wing: 'fh', need: 3, hint: 'Swipe up as the ring around the ball closes',
      intro: 'Swipe up as the ring around the ball closes', pass: (d) => d.ok, swipe: 'up' },
    { title: 'Backhand', wing: 'bh', need: 2, hint: 'Same swipe on your left side. Late goes low, early goes long',
      intro: 'Now on your backhand side', pass: (d) => d.ok, swipe: 'up' },
    // (automove is off for this one, and the ball goes out of reach)
    { title: 'Move', wing: 'mix', far: true, move: true, need: 2, hint: 'Tap the court where the ball is going to run there, then swipe',
      intro: 'Tap where the ball is going: you run there', pass: (d) => d.ok, swipe: 'move',
      miss: ['Tap where it\'s going', 'Tap the court early, then swipe as the ring closes'] },
    { title: 'Aim left', wing: 'fh', need: 2, hint: 'Swipe up and to the left. The ball goes where you swipe',
      intro: 'Swipe towards the left of the court', pass: (d) => d.ok && d.x < -0.8, swipe: 'left', fix: 'Swipe further left', not: 'It went in, but not far enough left' },
    { title: 'Aim right', wing: 'bh', need: 2, hint: 'Swipe up and to the right',
      intro: 'Now swipe towards the right', pass: (d) => d.ok && d.x > 0.8, swipe: 'right', fix: 'Swipe further right', not: 'It went in, but not far enough right' },
    { title: 'Slice', wing: 'bh', need: 2, hint: 'Swipe down for backspin. Top-left to bottom-right goes left',
      intro: 'Swipe down to slice', pass: (d) => d.ok && d.shot && d.shot.spin === 'Slice', swipe: 'down', fix: 'Swipe down', not: 'It went in, but a swipe up is a drive, not a slice' },
    { title: 'Drop shot', wing: 'fh', need: 1, hint: 'A short swipe drops the ball short. Land it in front of the service line',
      intro: 'A short swipe drops it short', pass: (d) => d.ok && d.y < CT.COURT.SL, swipe: 'short', fix: 'Shorter swipe', not: 'It went in, but past the service line' },
    { title: 'Lob', wing: 'fh', need: 1, hint: 'Swipe up slowly over a quarter of the screen or more, as the ball arrives',
      intro: 'A slow, long swipe up lobs', pass: (d) => d.ok && d.shot && d.shot.spin === 'Lob', swipe: 'lob', fix: 'Slower, longer swipe', not: 'It went in, but too quick a swipe for a lob' },
    { title: 'Volley', feed: 'volley', wing: 'fh', need: 2, hint: 'At the net, swipe as the ring closes, before the ball bounces',
      intro: 'You\'re at the net: hit it out of the air', pass: (d) => d.ok && d.shot && /volley/i.test(d.shot.kind), swipe: 'up', fix: 'Hit it before the bounce', not: 'It went in, but it had bounced first' },
    { title: 'Smash', feed: 'smash', need: 1, hint: 'Wait under the lob and swipe hard, up or down, as the ring closes',
      intro: 'A lob is coming: smash it', pass: (d) => d.ok && d.shot && d.shot.kind === 'overhead', swipe: 'smash', fix: 'Smash it out of the air', not: 'It went in, but it had bounced first' },
    { title: 'Play a point', rally: true, need: 1, hint: 'Rally with the CPU. Move it side to side and win one point',
      intro: 'Now win a point against the CPU', pass: (d) => d.ok },
  ];

  // Practice: one shot on repeat, as long as you like. Each is a lesson that
  // never ends (`wing` true: fed to the wing picked on the practice screen).
  const SHOT_TYPES = [
    { id: 'drive', title: 'Drive', sub: 'Topspin or flat', wing: true, hint: 'Swipe up as the ring around the ball closes. A fast flick hits harder',
      pass: (d) => d.ok && d.shot && d.shot.spin !== 'Slice' && d.shot.spin !== 'Lob', not: 'It went in, but as a slice or lob', fix: 'Quick swipe up', swipe: 'up' },
    { id: 'slice', title: 'Slice', sub: 'Swipe down', wing: true, hint: 'Swipe down for backspin. Top-left to bottom-right goes left',
      pass: (d) => d.ok && d.shot && d.shot.spin === 'Slice', not: 'It went in, but a swipe up is a drive', fix: 'Swipe down', swipe: 'down' },
    { id: 'drop', title: 'Drop shot', sub: 'Short swipe', wing: true, hint: 'A short swipe drops the ball short. Land it in front of the service line',
      pass: (d) => d.ok && d.y < CT.COURT.SL, not: 'It went in, but past the service line', fix: 'Shorter swipe', swipe: 'short' },
    { id: 'lob', title: 'Lob', sub: 'Slow, long swipe', wing: true, hint: 'Swipe up slowly over a quarter of the screen or more, as the ball arrives',
      pass: (d) => d.ok && d.shot && d.shot.spin === 'Lob', not: 'It went in, but too quick a swipe for a lob', fix: 'Slower, longer swipe', swipe: 'lob' },
    { id: 'volley', title: 'Volley', sub: 'At the net', wing: true, feed: 'volley', hint: 'At the net, swipe as the ring closes, before the ball bounces',
      pass: (d) => d.ok && d.shot && /volley/i.test(d.shot.kind), not: 'It went in, but it had bounced first', fix: 'Hit it before the bounce', swipe: 'up' },
    { id: 'smash', title: 'Smash', sub: 'Off a lob', feed: 'smash', hint: 'Wait under the lob and swipe hard, up or down, as the ring closes',
      pass: (d) => d.ok && d.shot && d.shot.kind === 'overhead', not: 'It went in, but it had bounced first', fix: 'Smash it out of the air', swipe: 'smash' },
    { id: 'serve', title: 'Serve', sub: 'Both boxes', serve: true, hint: 'Tap to toss, then swipe up as the ball tops out in the ring',
      pass: (d) => d.ok, swipe: 'up' },
    { id: 'return', title: 'Return', sub: 'Of a real serve', feed: 'return', hint: 'The machine serves at full pace. Swipe as the ring closes',
      pass: (d) => d.ok, swipe: 'up' },
  ];
  const WING_NAMES = { fh: 'forehand', bh: 'backhand', mix: 'both wings' };
  let practiceWing = 'fh';
  try { practiceWing = WING_NAMES[localStorage.getItem('ct.pwing')] ? localStorage.getItem('ct.pwing') : 'fh'; } catch (e) { /* storage is optional */ }

  // the lesson being played: a tutorial step, or the shot being practised
  function lesson() { return tut.practice || LESSONS[tut.i]; }

  function startPractice(id) {
    const T = SHOT_TYPES.find((t) => t.id === id);
    if (!T) return;
    const wing = T.wing ? practiceWing : undefined;
    me = 0;
    tut = { i: 0, done: 0, made: 0, tried: 0, streak: 0, best: 0,
      practice: { ...T, wing, title: T.title + (wing ? ' · ' + WING_NAMES[wing] : ''), need: Infinity, intro: T.hint } };
    $('practice').hidden = true;
    runLesson();
  }

  function showPractice() {
    document.querySelectorAll('[data-wing]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.wing === practiceWing)));
    $('practice').hidden = false;
    $('practice').scrollTop = 0;
  }

  // A brand-new player lands straight in one guided point against Chill
  // (the hand shows each swipe), then picks: the tutorial, a tiebreak or the
  // menu. Only ever once ('ct.demo'); nothing is saved or counted.
  let demo = false;
  // ...and in it, time stops at the moment to hit ('toss': the top of your
  // toss, 'hit': the ball at your racket) until you swipe
  let demoFrozen = null, demoGo = -1;   // (game time until which it doesn't stop again: the swipe plays out)
  function setDemo(on) {
    demo = on;
    demoFrozen = null; demoGo = -1;
    document.body.classList.toggle('demo', on);
  }
  function demoHold() {
    if (!demo || !game || game.control[me] !== 'human') return false;
    if (!demoFrozen && game.time >= demoGo) {
      const info = CT.incomingInfo(game, me);
      if (game.phase === 'toss' && game.server === me && game.ball.vel.z <= 0) demoFrozen = 'toss';
      else if (game.phase === 'rally' && info && info.reach && info.t <= 0.03) demoFrozen = 'hit';
      if (demoFrozen) { showMsg('Swipe now', demoFrozen === 'toss' ? 'Swipe up to serve' : 'Swipe up to hit it back', 'neutral'); msgTimer = Infinity; }
    }
    return !!demoFrozen;
  }
  function startDemo() {
    me = 0;
    tut = null;
    setDemo(true);
    canSave = false;
    try { localStorage.setItem('ct.demo', '1'); } catch (e) { /* storage is optional */ }
    const cpuChar = humanChar === 'octopus' ? 'philosopher' : 'octopus';
    beginMatch({ p0: humanChar, p1: cpuChar, control: ['human', 'cpu'], autoMove: [true, false], firstServer: 0, format: 'tb',
      ...CT.levelOpts('chill'), timeScale: LESSON_TIME, demo: true });
    showMsg('Your serve', 'Tap to toss the ball, then swipe up', 'neutral');
  }
  function demoOver(youWon) {
    setDemo(false);
    // (the scoreboard stays hidden behind the end card)
    document.body.classList.add('demo');
    setGhost(null); setHint('');
    $('endTitle').textContent = youWon ? 'Nice point!' : 'Good try';
    $('endScore').textContent = '';
    $('endStats').hidden = true;
    document.body.classList.add('ended');
    $('end').classList.toggle('lost', !youWon);
    $('endNote').textContent = 'That\'s the game. Learn every shot in the tutorial, or play a tiebreak against the CPU.';
    $('endNote').hidden = false;
    $('rematch').textContent = 'Play a tiebreak';
    $('endTut').hidden = false;
    $('end').hidden = false;
    leaveFullscreen();
  }

  function startTutorial() {
    me = 0;
    setDemo(false);
    tut = { i: 0, done: 0 };
    runLesson();
  }

  function runLesson() {
    const L = lesson();
    tut.done = 0;
    const chars = { p0: humanChar, p1: humanChar === 'octopus' ? 'philosopher' : 'octopus' };
    // the last lesson is a real point against the easiest CPU
    // (lessons and practice keep the old slow 75% clock, slower than Chill's)
    if (L.rally) beginMatch({ ...chars, control: ['human', 'cpu'], autoMove: [autoMove, false], ...CT.levelOpts('chill'), timeScale: LESSON_TIME });
    else beginMatch({ ...chars, timeScale: LESSON_TIME, control: ['human', 'feeder'], autoMove: [autoMove && !L.move, false],
      drill: { serve: !!L.serve, wing: L.wing, feed: L.feed, far: !!L.far, reps: 0, vary: !!tut.practice } });
    showMsg(L.title, L.intro, 'neutral');
    tut.ghost = !!L.swipe;
    hintForState();
  }

  // A rep missed from where no swipe would have made it: out of reach, or
  // stretched, jammed or on the run (the shot's note says which). The
  // finger isn't brought back for those, as if the swipe had been wrong.
  const unmakeable = (d) => !d.ok && (!!d.outOfReach || !!(d.shot && d.shot.note));
  // What to do after a rep that didn't pass: the big words say what to do
  // next time, the small ones what happened.
  const TIMING_MS = 60;   // further off than this, the advice is about timing
  function advice(L, d) {
    if (d.ok) return [L.fix || 'Again', L.not || 'It went in, but not the shot this lesson wants'];
    const s = d.shot;
    if (d.text === 'Fault' || (d.text === 'Net' && L.serve)) {
      if (s && Math.abs(s.errMs) > TIMING_MS) return [s.errMs > 0 ? 'Swipe earlier' : 'Swipe later', 'The serve missed the box. Swipe as the ball tops out'];
      if (d.text === 'Net') return ['Swipe longer', 'The serve hit the net'];
      // (a slanted swipe takes a serve out past the sideline)
      if (d.x != null && Math.abs(d.x) > CT.COURT.SW) return ['Swipe straighter', 'The serve went wide of the box'];
      return s && s.overhit ? ['Swipe slower', 'Too fast a flick flies long'] : ['Swipe shorter', 'The serve landed past the box'];
    }
    if ((!s || d.text === 'Missed') && L.miss) return L.miss;
    // (out of position: it wasn't the swipe that missed)
    if (unmakeable(d)) return d.outOfReach ? ['Get there sooner', 'It went by out of reach'] : ['Get there sooner', s.note + ', so a hard ball to make'];
    if (!s || d.text === 'Missed') return ['Swipe as the ring closes', 'You didn\'t hit the ball'];
    if (Math.abs(s.errMs) > TIMING_MS) return [s.errMs > 0 ? 'Swipe earlier' : 'Swipe later', (s.errMs > 0 ? 'Late' : 'Early') + ' by ' + Math.abs(s.errMs) + ' ms, so it missed'];
    if (s.overhit) return ['Swipe slower', 'Too fast a flick flies long'];
    if (d.text === 'Net') return ['Swipe longer', 'It hit the net. A longer swipe goes deeper'];
    if (d.x != null && Math.abs(d.x) > CT.COURT.SW) return ['Aim more to the middle', 'It went wide'];
    return ['Swipe shorter', 'It went long'];
  }

  function onDrill(d) {
    const L = lesson();
    if (d.ok === null) return;
    const good = L.pass(d);
    if (tut.practice) {
      tut.tried++;
      if (good) { tut.made++; tut.streak++; tut.best = Math.max(tut.best, tut.streak); } else tut.streak = 0;
      realSfx(good ? 'won' : 'lost', {});
      const score = `${tut.made} of ${tut.tried}`;
      if (good) showMsg(tut.streak >= 3 ? tut.streak + ' in a row' : 'Nice', score, 'good');
      else { const [big, sub] = advice(L, d); showMsg(big, sub + ' · ' + score, 'warn'); }
      if (good || L.swipe === 'move' || !unmakeable(d)) showSwipe(L, !good);
      updateHud();
      return;
    }
    if (good) tut.done++;
    // the same chimes as a point in a match, ringing longer for a lesson done
    realSfx(good ? 'won' : 'lost', { result: tut.done >= L.need ? 'game' : null });
    if (tut.done < L.need) {
      if (good) showMsg('Nice', (L.need - tut.done) + ' more', 'good');
      else { const [big, sub] = advice(L, d); showMsg(big, sub, 'warn'); }
      if (good || L.swipe === 'move' || !unmakeable(d)) showSwipe(L, !good);
      return;
    }
    if (tut.i + 1 < LESSONS.length) {
      tut.i++;
      tut.done = 0;
      // the next lesson starts once the cheer has been seen
      const g = game;
      setTimeout(() => { if (tut && game === g) runLesson(); }, 1200);
      showMsg('Done', 'Next: ' + LESSONS[tut.i].title.toLowerCase(), 'good');
      return;
    }
    tut = null;
    markSeen();
    // the practice point's match stops here, as a finished match would:
    // otherwise the CPU could go on serving behind this screen
    CT.stopGame(game);
    $('endTitle').textContent = 'Tutorial done';
    $('endScore').textContent = '';
    $('endStats').hidden = true;
    document.body.classList.add('ended');
    $('end').classList.remove('lost');
    $('endNote').textContent = 'One more thing: running and power shots wear down the bar under your name. When it runs low you get slower and your timing gets harder. Start on Chill.';
    $('endNote').hidden = false;
    $('rematch').textContent = 'Play vs CPU';
    $('end').hidden = false;
    leaveFullscreen();
    CT.Music.setPlaying(false);
  }

  // ---------------- sound ----------------
  let audio = null, master = null, muted = false, mixOut = null;   // (mixOut: everything, just before the speaker)
  // the rain's own way out, around the limiter (see ensureAudio)
  let rainOut = null;
  try { muted = localStorage.getItem('ct.sfx') === '0'; } catch (e) { /* storage is optional */ }
  // recorded racket hits and bounces instead of made-up ones (Settings, on
  // unless turned off)
  let realSounds = true;
  try { realSounds = localStorage.getItem('ct.realsfx') !== '0'; } catch (e) { /* storage is optional */ }
  // the ball cam on a fast winner (Settings, on unless turned off)
  let ballCamOn = true;
  try { ballCamOn = localStorage.getItem('ct.ballcam') !== '0'; } catch (e) { /* storage is optional */ }
  // a short buzz as you hit the ball: off unless picked in Settings
  let haptics = false;
  try { haptics = localStorage.getItem('ct.haptics') === '1'; } catch (e) { /* storage is optional */ }
  const SFX_GAIN = 2.6;   // sound effects level
  function ensureAudio() {
    if (audio) return;
    // (?alat=balanced or ?alat=playback gives the audio a bigger buffer, a
    // test switch for a phone whose sound still stutters: steadier, but the
    // hits come a few ms later)
    const lat = /[?&]alat=(balanced|playback)\b/.exec(location.search);
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      audio = lat ? new AC({ latencyHint: lat[1] }) : new AC();
    } catch (e) { audio = null; }
    if (!audio) return;
    // Everything runs through a limiter so it can be loud without crackling.
    master = audio.createDynamicsCompressor();
    master.threshold.value = -10; master.knee.value = 6; master.ratio.value = 12;
    master.attack.value = 0.003; master.release.value = 0.15;
    const makeup = audio.createGain();
    makeup.gain.value = 1.4;
    // Rain 3D's rain skips the limiter: through it, every hit and bounce
    // pulled the rain down by up to 5 dB for a moment, so it sounded jerky
    // (Rahul). It meets the rest after the limiter, at the same level as
    // before, and a last catch only acts on a peak near clipping.
    const out = mixOut = audio.createDynamicsCompressor();
    out.threshold.value = -1; out.knee.value = 0; out.ratio.value = 20;
    out.attack.value = 0.001; out.release.value = 0.1;
    out.connect(audio.destination);
    master.connect(makeup).connect(out);
    rainOut = audio.createGain();
    rainOut.gain.value = makeup.gain.value;
    rainOut.connect(out);
    CT.Music.setTrack(music === 'zen' ? 'zen' : 'match');
    CT.Music.setOn(music !== 'off');
    CT.Music.start(audio, master);
    loadSamples();
    updateRain();
  }
  function blip(freq, dur, type, gain, slide, at) {
    if (!audio || muted) return;
    try {
      const t = audio.currentTime;
      const s = placeAt(t, at);
      const o = audio.createOscillator(), gn = audio.createGain();
      o.type = type || 'square';
      o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
      gn.gain.setValueAtTime((gain || 0.08) * SFX_GAIN * (s ? 1 - s.dist * 0.45 : 1), t);
      gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(gn).connect(s ? s.dest : master);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* audio is optional */ }
  }

  // 3D sound: in first person the ball's hits, bounces and net cords
  // come from where they happen, heard from your head (HRTF, best on
  // headphones). The chase view keeps the plain mix.
  function spatialOn() { return !!game && renderer.view === 'first'; }
  // game (x across, y down the court, z up) to Web Audio (y up, -z ahead)
  function setXYZ(node, x, y, z) {
    if (node.positionX) { node.positionX.value = x; node.positionY.value = z; node.positionZ.value = -y; }
    else node.setPosition(x, z, -y);
  }
  // A panner at p plus the air between: returns { dest, dist } where dist
  // is 0 within 2 m and 1 at 24 m (the far baseline), or null when the
  // sound shouldn't be placed. The panner only turns the sound; how loud it
  // is for its distance stays with each sound, as in the plain mix.
  function placeAt(t, p) {
    if (!p || !spatialOn()) return null;
    const c = renderer.cam;
    const z = p.z || 0;
    const d = Math.hypot(p.x - c.x, p.y - c.y, z - c.z);
    // (a few panners, each with its own air, taken in turn: a new HRTF
    // panner and filter for every sound made the phone's audio stutter)
    const k = panIdx++ % PAN_POOL;
    let slot = panners[k];
    if (!slot) {
      const pn = audio.createPanner(), lp = audio.createBiquadFilter();
      pn.panningModel = 'HRTF';
      pn.distanceModel = 'linear'; pn.rolloffFactor = 0;
      lp.type = 'lowpass';
      pn.connect(lp).connect(master);
      slot = panners[k] = { pn, lp };
    }
    setXYZ(slot.pn, p.x, p.y, z);
    const dist = CT.clamp((d - 2) / 22, 0, 1);
    slot.lp.frequency.setValueAtTime(7500 - dist * 4500, t);
    return { dest: slot.pn, dist };
  }
  const PAN_POOL = 4, panners = [];
  let panIdx = 0;
  // the listener rides on the camera: the eyes in first person
  function placeListener() {
    if (!audio || !spatialOn() || !renderer.cam.F) return;
    const c = renderer.cam, L = audio.listener, F = c.F, U = c.U;
    try {
      setXYZ(L, c.x, c.y, c.z);
      if (L.forwardX) {
        L.forwardX.value = F.x; L.forwardY.value = F.z; L.forwardZ.value = -F.y;
        L.upX.value = U.x; L.upY.value = U.z; L.upZ.value = -U.y;
      } else L.setOrientation(F.x, F.z, -F.y, U.x, U.z, -U.y);
    } catch (e) { /* audio is optional */ }
  }
  // where a ball sound happened: the event's own spot, or the ball now
  // (events from an older host carry no spot)
  function soundAt(d, ground) {
    if (typeof d.x === 'number' && typeof d.y === 'number') return { x: d.x, y: d.y, z: ground ? 0 : d.z || 0 };
    const b = game && game.ball && game.ball.pos;
    return b ? { x: b.x, y: b.y, z: ground ? 0 : b.z } : null;
  }

  // Zen mode swaps the chiptune blips for sounds closer to a real court: a
  // noise burst through filters for the strings, a sine thump for the body,
  // and soft chimes for points.
  // Sounds from the far end are quieter and duller. dist is 0 at your
  // baseline and 1 at the far one.
  let sfxNoise = null;
  function noiseBuf() {
    if (!sfxNoise) {
      const len = audio.sampleRate * 0.5;
      sfxNoise = audio.createBuffer(1, len, audio.sampleRate);
      const d = sfxNoise.getChannelData(0);
      let s = 4242;
      for (let i = 0; i < len; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i] = (s / 0x7fffffff) * 2 - 1; }
    }
    return sfxNoise;
  }
  function noisy(t, dur, vol, type, f, q, dest) {
    const src = audio.createBufferSource(), fl = audio.createBiquadFilter(), gn = audio.createGain();
    src.buffer = noiseBuf();
    fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    gn.gain.setValueAtTime(vol * SFX_GAIN, t);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(fl).connect(gn).connect(dest);
    src.start(t); src.stop(t + dur + 0.02);
  }
  // Recorded sounds (in sound/), decoded once the audio starts. The net
  // is a real tennis ball into a real net: two takes, played in turn.
  // The racket and bounce recordings (Real sounds in Settings): CC0 takes
  // from Freesound, a few of each so repeats don't sound like a loop.
  // Hits, serves and slices: jamesdrake89's tennis pack (sounds 662256,
  // 662263, 662265, 662266, 662268, 662269); bounces: amsaenz03 (788264).
  const takes = (name, n) => Array.from({ length: n }, (_, i) => `sound/${name}-${i + 1}.wav`);
  const SAMPLES = { net: ['sound/net-1.wav', 'sound/net-2.wav'], hit: takes('hit', 4), serve: takes('serve', 3), slice: takes('slice', 3), bounce: takes('bounce', 3) };
  const sampleTurn = {};
  // the next take of a set, in turn (null until they've loaded)
  function nextTake(k) {
    const list = (samples[k] || []).filter(Boolean);
    if (!list.length) return null;
    sampleTurn[k] = ((sampleTurn[k] || 0) + 1) % list.length;
    return list[sampleTurn[k]];
  }
  const samples = {};
  let netTake = 0;
  function loadSamples() {
    for (const k in SAMPLES) {
      samples[k] = [];
      SAMPLES[k].forEach((url, i) => {
        fetch(url).then((r) => r.arrayBuffer())
          .then((ab) => new Promise((ok, no) => audio.decodeAudioData(ab, ok, no)))
          .then((buf) => { samples[k][i] = buf; })
          .catch(() => { /* the sound is optional */ });
      });
    }
  }
  // Rain 3D's thunder: real recordings (CC0, Freesound 672776 DaniloSFX and
  // 436794 roboroo for the cracks, 404842 hifijohn for the distant rumble),
  // fetched the first time a Rain 3D match starts
  const THUNDER = { crack: ['sound/thunder-crack-1.mp3', 'sound/thunder-crack-2.mp3'], rumble: ['sound/thunder-rumble.mp3'] };
  let thunderAsked = false, crackTake = 0;
  function loadThunder() {
    if (thunderAsked || !audio) return;
    thunderAsked = true;
    for (const k in THUNDER) {
      samples[k] = [];
      THUNDER[k].forEach((url, i) => {
        fetch(url).then((r) => r.arrayBuffer())
          .then((ab) => new Promise((ok, no) => audio.decodeAudioData(ab, ok, no)))
          .then((buf) => { samples[k][i] = buf; })
          .catch(() => { /* the sound is optional */ });
      });
    }
  }
  // Thunder has its own way into the mix, so it can drop under the announcer
  // (Rahul: the voice shouldn't fight the thunder). thunderAt: when the last
  // crack began, on the audio clock; the voice waits out its first blast.
  let thunderBus = null, thunderAt = -1;
  function thunderOut() {
    if (!thunderBus) { thunderBus = audio.createGain(); thunderBus.connect(master); }
    return thunderBus;
  }
  // a strike `dist` m away: the crack arrives at the speed of sound, and a
  // far one is quieter and duller (the air takes the top off it)
  function thunder(dist) {
    if (!audio || muted) return;
    const takes = (samples.crack || []).filter(Boolean);
    if (!takes.length) return;
    try {
      const t = audio.currentTime + dist / 343, far = CT.clamp((dist - 150) / 550, 0, 1);
      const lp = audio.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 9000 - far * 7800;
      lp.connect(thunderOut());
      playSample(t, takes[crackTake++ % takes.length], 0.5 - far * 0.3, 1, lp);
      thunderAt = t;
    } catch (e) { /* audio is optional */ }
  }
  // an unforced error: the sky grumbles, low and far off
  function rumble() {
    if (!audio || muted) return;
    const take = (samples.rumble || [])[0];
    if (!take) return;
    try { playSample(audio.currentTime + 0.3, take, 0.3, 0.9 + Math.random() * 0.15, thunderOut()); } catch (e) { /* audio is optional */ }
  }

  // The announcer: a voice calls out each achievement as it goes up on the
  // billboard (Rahul picked voice "F dry", 2026-12-24), and is the umpire too:
  // out, fault, then the score after each point (Rahul: "should also say umpire
  // things"). Clips in sound/voice/ (achievement names) and sound/voice/umpire/
  // (Kokoro TTS, Apache-2.0, voice af_bella pitched down, no reverb). One
  // switch in Settings; quiet with Sound off and in the tutorial.
  let announcer = true;
  try { announcer = localStorage.getItem('ct.announcer') !== '0'; } catch (e) { /* storage is optional */ }
  const VOICE_VOL = 0.15;
  const voiceClips = {};   // url -> decoded clip, or the promise of one
  const voiceUrl = (name) => `sound/voice/${name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '')}.mp3`;
  const umpUrl = (key) => `sound/voice/umpire/${key}.mp3`;
  // every umpire line: the score with the server's first (s-<server>-<receiver>),
  // tiebreak numbers (n-*, said leader first, then the leader's name), and the rest
  const UMPIRE = [
    ...[0, 1, 2, 3].flatMap((a) => [0, 1, 2, 3].filter((b) => !(a === b && (a === 0 || a === 3))).map((b) => `s-${a}-${b}`)),
    'deuce', 'adv-server', 'adv-receiver', 'game', 'set', 'match', 'out', 'fault', 'double-fault', 'time-violation', 'tiebreak',
    ...['octopus', 'philosopher'].flatMap((c) => [`adv-${c}`, `game-${c}`, `set-${c}`, `match-${c}`, `name-${c}`]),
    ...Array.from({ length: 21 }, (_, i) => `n-${i}`), ...Array.from({ length: 12 }, (_, i) => `all-${i + 1}`),
  ];
  function loadClip(url) {
    if (!audio || voiceClips[url]) return voiceClips[url];
    return (voiceClips[url] = fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then((ab) => new Promise((ok, no) => audio.decodeAudioData(ab, ok, no)))
      .then((buf) => (voiceClips[url] = buf))
      .catch(() => { delete voiceClips[url]; }));
  }
  const loadVoice = (name) => loadClip(voiceUrl(name));
  // at a match's start: the umpire's lines decoded (they're short and come
  // every point), and every achievement clip fetched once so it's kept for offline
  let voiceWarm = false;
  function warmVoice() {
    if (!announcer || !audio) return;
    UMPIRE.forEach((k) => loadClip(umpUrl(k)));
    if (voiceWarm) return;
    voiceWarm = true;
    const names = new Set(CT.ACHIEVEMENTS.map((a) => a.name));
    setTimeout(() => names.forEach((n) => fetch(voiceUrl(n)).catch(() => { /* offline: later */ })), 4000);
  }
  // (Rahul, 2026-12-25: the Announcer switch decides, so it talks in Zen too)
  const voiceOn = () => audio && !muted && announcer && !tut && !demo;
  // One voice: lines are queued on the audio clock so the umpire and the
  // achievements never talk over each other. A line that would start more
  // than `late` s from now is dropped (a stale score is worse than none).
  let voiceFreeAt = 0;
  const THUNDER_CLEAR = 0.7, THUNDER_DUCK = 0.25;   // (s after a crack starts; thunder's level under the voice, about -12 dB)
  function say(urls, late) {
    if (!voiceOn()) return;
    const clips = urls.map(loadClip);
    const go = () => {
      if (!voiceOn() || !clips.every((c) => c instanceof AudioBuffer)) return;
      const now = audio.currentTime;
      // (a far crack still on its way doesn't hold the voice: it'll arrive ducked)
      const clear = thunderAt <= now + 0.3 ? thunderAt + THUNDER_CLEAR : 0;
      let t = Math.max(now + 0.03, voiceFreeAt, clear);
      if (t - now > late) return;
      const from = t;
      try {
        for (const buf of clips) { playSample(t, buf, VOICE_VOL, 1, master); t += buf.duration; }
        // thunder ducks under the voice, and comes back up after it
        if (thunderBus) {
          thunderBus.gain.setTargetAtTime(THUNDER_DUCK, from - 0.1, 0.03);
          thunderBus.gain.setTargetAtTime(1, t + 0.05, 0.3);
        }
      } catch (e) { return; /* audio is optional */ }
      voiceFreeAt = t + 0.2;
    };
    if (clips.every((c) => c instanceof AudioBuffer)) { go(); return; }
    // not decoded yet: say it if it's ready within 0.6 s
    const at = performance.now();
    Promise.all(clips).then((bufs) => { bufs.forEach((b, i) => { clips[i] = b; }); if (performance.now() - at < 600) go(); });
  }
  const announce = (name) => say([voiceUrl(name)], 2);
  // the umpire's call of the score after a point
  function scoreCall(d) {
    const ids = game.players.map((p) => p.ch.id), same = ids[0] === ids[1];
    const who = (pre, side) => umpUrl(same ? pre : `${pre}-${ids[side]}`);
    if (d.result === 'match') return [who('match', d.winner)];
    if (d.result === 'set') return [who('set', d.winner)];
    if (d.result === 'game') {
      const tb = d.format !== 'tb' && d.games[0] === 6 && d.games[1] === 6;
      return [who('game', d.winner), ...(tb ? [umpUrl('tiebreak')] : [])];
    }
    const p = d.points;
    if (d.tiebreak) {
      const hi = Math.max(p[0], p[1]), lo = Math.min(p[0], p[1]);
      if (hi > 20) return null;
      if (hi === lo) return [umpUrl(hi <= 12 ? `all-${hi}` : `n-${hi}`)];
      const lead = p[0] > p[1] ? 0 : 1;
      return [umpUrl(`n-${hi}`), umpUrl(`n-${lo}`), ...(same ? [] : [umpUrl(`name-${ids[lead]}`)])];
    }
    const s = d.server, a = p[s], b = p[1 - s];
    if (a >= 3 && b >= 3) {
      if (a === b) return [umpUrl('deuce')];
      const lead = a > b ? s : 1 - s;
      return [same ? umpUrl(lead === s ? 'adv-server' : 'adv-receiver') : umpUrl(`adv-${ids[lead]}`)];
    }
    return [umpUrl(`s-${a}-${b}`)];
  }
  function umpirePoint(d) {
    if (!voiceOn()) return;
    if (d.text === 'Out') say([umpUrl('out')], 0.4);
    else if (d.text === 'Double fault') say([umpUrl('double-fault')], 0.4);
    const call = scoreCall(d);
    if (call) setTimeout(() => say(call, 1.5), 900);
  }

  // Rain 3D's rain: a steady recording, looped under everything while the
  // wet court is showing (Rahul: the silence felt wrong). Fetched the first
  // time it's needed; it fades in and out with the theme and the sound switch.
  const RAIN_URL = 'sound/rain-loop.mp3', RAIN_VOL = 0.38;   // (Rahul: a little under the hits)
  // Firefox on Android plays everything here through a buffer of a few
  // milliseconds and ignores latencyHint (Mozilla bugs 2087144 and 2020377),
  // so a busy moment like a bounce can leave a gap, and in steady rain a gap
  // is heard. An <audio> element there has a deep buffer of its own, so the
  // rain plays through one. Everywhere else it stays in the mix: an element
  // would stop the music from the player's other apps.
  // (?rain=own or ?rain=mix picks one, to compare them on a phone)
  const rainPick = /[?&]rain=(own|mix)\b/.exec(location.search);
  const RAIN_OWN = rainPick ? rainPick[1] === 'own' : /Android/.test(navigator.userAgent) && /Firefox\//.test(navigator.userAgent);
  let rainGain = null, rainAsked = false, rainEl = null, rainBuf = null, rainTo = 0, rainTick = 0;
  // seconds from..to of a recording as a WAV file, which an element loops
  // without the gap an mp3 has at its ends
  function wavOf(buf, from, to) {
    const rate = buf.sampleRate, d = buf.getChannelData(0).subarray(Math.round(from * rate), Math.round(to * rate));
    const v = new DataView(new ArrayBuffer(44 + d.length * 2));
    const word = (at, s) => { for (let i = 0; i < 4; i++) v.setUint8(at + i, s.charCodeAt(i)); };
    word(0, 'RIFF'); v.setUint32(4, 36 + d.length * 2, true); word(8, 'WAVE');
    word(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    word(36, 'data'); v.setUint32(40, d.length * 2, true);
    for (let i = 0; i < d.length; i++) v.setInt16(44 + i * 2, CT.clamp(d[i], -1, 1) * 32767, true);
    return new Blob([v.buffer], { type: 'audio/wav' });
  }
  // plays it if it should be heard and isn't (the browser can refuse before
  // the first tap, and a phone call stops it)
  function wakeRain() {
    if (!rainEl || !rainTo || !rainEl.paused || document.hidden) return;
    const p = rainEl.play();
    if (p) p.catch(() => { /* the next tap tries again */ });
  }
  function fadeRain(to) {
    rainTo = to;
    wakeRain();
    if (rainTick) return;
    rainTick = setInterval(() => {
      const v = rainEl.volume, next = v + (rainTo - v) * (1 - Math.exp(-0.05 / (rainTo > v ? 1.4 : 0.6)));
      if (Math.abs(rainTo - next) > 0.004) { rainEl.volume = next; recRainLevel(); return; }
      rainEl.volume = rainTo;
      recRainLevel();
      clearInterval(rainTick); rainTick = 0;
      if (!rainTo) rainEl.pause();
    }, 50);
  }
  function updateRain() {
    if (!audio) return;
    // (with the storm on, a match is dry until the first winner's lightning)
    const st = renderer.storm;
    const on = theme === 'rain' && !muted && !(st && st.rain === 0 && !(st.rainFrom && performance.now() / 1000 >= st.rainFrom));
    if (on && !rainAsked) {
      rainAsked = true;
      rainGain = audio.createGain();
      rainGain.gain.value = 0;
      rainGain.connect(rainOut);
      fetch(RAIN_URL).then((r) => r.arrayBuffer())
        .then((ab) => new Promise((ok, no) => audio.decodeAudioData(ab, ok, no)))
        .then((buf) => {
          // (Freesound 238431 PhilllChabbb, CC0: 30 s cut to loop with a crossfade,
          // padded 50 ms each side so the loop never lands on the mp3's edges)
          const from = 0.05, to = Math.max(0.1, buf.duration - 0.05);
          if (RAIN_OWN) {
            rainEl = new Audio(URL.createObjectURL(wavOf(buf, from, to)));
            rainEl.loop = true; rainEl.volume = 0;
            rainBuf = buf;
            recRain();
            updateRain();
            return;
          }
          const src = audio.createBufferSource();
          src.buffer = buf; src.loop = true;
          src.loopStart = from; src.loopEnd = to;
          src.connect(rainGain);
          src.start(0, from);
          updateRain();
        })
        .catch(() => { /* the sound is optional */ });
      return;
    }
    if (rainEl) fadeRain(on ? RAIN_VOL * rainOut.gain.value : 0);
    else if (rainGain) rainGain.gain.setTargetAtTime(on ? RAIN_VOL : 0, audio.currentTime, on ? 1.4 : 0.6);
  }

  // Record a clip (the red-bordered Record button): the game films its own court and records its
  // own sound, straight to a video file. A phone's screen recorder can't hear
  // most of it: Chrome tells Android not to let other apps record its sound
  // (so the installed app is silent), and Firefox plays Web Audio through
  // Android's low-latency path, which the recorder (and the system
  // equalizer, Mozilla bug 2087455) never sees, so only the rain's own
  // <audio> got in (Rahul, Nothing Phone 4a). The scoreboard, buttons and
  // messages are page elements, not the court, so they aren't in the clip;
  // the billboard is.
  const REC_TYPES = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const recOk = (t) => { try { return MediaRecorder.isTypeSupported(t); } catch (e) { return false; } };
  const recCan = typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;
  const REC_WEBM = recCan ? REC_TYPES.find((t) => /webm/.test(t) && recOk(t)) || '' : '';
  let recType = !recCan ? '' : REC_TYPES.find(recOk) || '';
  try { if (REC_WEBM && localStorage.getItem('ct.recwebm') === '1') recType = REC_WEBM; } catch (e) { /* storage is optional */ }
  const REC_NO_PICTURE = 40e3;   // bytes a second: below it, an MP4 is sound alone
  let rec = null;   // { mr, dest, tracks, rainSrc, rainGain, copy, cx, vtrack, ran, from }
  // Firefox's rain plays from its own element, outside the mix: a copy of it
  // goes to the clip only, at the element's level
  function recRain() {
    if (!rec || rec.rainSrc || !rainEl || !rainBuf) return;
    const src = audio.createBufferSource(), g = audio.createGain();
    src.buffer = rainBuf; src.loop = true;
    src.loopStart = 0.05; src.loopEnd = Math.max(0.1, rainBuf.duration - 0.05);
    src.connect(g).connect(rec.dest);
    src.start(0, 0.05);
    rec.rainSrc = src; rec.rainGain = g;
    recRainLevel();
  }
  function recRainLevel() {
    if (rec && rec.rainGain && rainEl) rec.rainGain.gain.value = rainEl.paused ? 0 : rainEl.volume;
  }
  function updateRecUi() {
    const b = $('recBtn');
    b.hidden = !recType || (hidden('recbtn') && !rec);
    b.lastChild.textContent = rec ? 'Stop' : 'Record';
    b.setAttribute('aria-label', rec ? 'Stop recording and save the clip' : 'Record a clip');
    b.title = rec ? 'Stop recording' : 'Record a clip';
    document.body.classList.toggle('recording', !!rec);
  }
  function startRec() {
    ensureAudio();
    if (!recType || rec || !audio || !mixOut) return false;
    const dest = audio.createMediaStreamDestination();
    mixOut.connect(dest);
    // The court is filmed through a copy, redrawn each frame from what's on
    // screen: the flat court, or in the 3D themes the 3D view and the guides
    // over it (there the flat court underneath stays still, so a clip of it
    // had no frames at all: sound only, in Chrome and Firefox alike). The
    // copy is the game's own drawing size (Graphics sets it), up to
    // 1920 x 1080, with both sides a multiple of 16, a size phone video
    // encoders take (Chrome on Android drops canvases bigger than that,
    // crbug 897727), and each frame is handed over by hand (requestFrame),
    // as a canvas that's not on the page may never be filmed on its own.
    // Firefox still filmed one frame a second from a copy off the page
    // (Rahul), so it sits on the page, 2 px across, under the court.
    const court = $('court'), cw = court.width, ch = court.height;
    const fit = Math.min(1, 1920 / Math.max(cw, ch), 1080 / Math.min(cw, ch));
    const copy = document.createElement('canvas');
    copy.width = Math.max(16, Math.floor(cw * fit / 16) * 16);
    copy.height = Math.max(16, Math.floor(ch * fit / 16) * 16);
    const cx = copy.getContext('2d', { alpha: false });
    copy.setAttribute('aria-hidden', 'true');
    copy.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;z-index:-1;pointer-events:none';
    document.body.appendChild(copy);
    const vid = copy.captureStream(0), vtrack = vid.getVideoTracks()[0];
    const tracks = [...vid.getVideoTracks(), ...dest.stream.getAudioTracks()];
    let mr;
    try {
      mr = new MediaRecorder(new MediaStream(tracks), { mimeType: recType, videoBitsPerSecond: 12e6, audioBitsPerSecond: 160e3 });
    } catch (e) {
      mixOut.disconnect(dest); tracks.forEach((t) => t.stop()); copy.remove();
      return false;
    }
    const chunks = [];
    mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const r = rec = { mr, dest, tracks, rainSrc: null, rainGain: null, copy, cx, vtrack, ran: 0, from: performance.now() };
    mr.onstop = () => {
      try { mixOut.disconnect(r.dest); } catch (e) { /* already gone */ }
      if (r.rainSrc) r.rainSrc.stop();
      r.tracks.forEach((t) => t.stop());
      r.copy.remove();
      if (!chunks.length) return;
      const blob = new Blob(chunks, { type: chunks[0].type || recType.split(';')[0] });
      // An MP4 the size of its sound alone (~20 KB a second; a picture adds
      // far more) lost its picture in the phone's encoder: from then on
      // clips are WebM, which Chrome encodes itself
      const secs = (r.ran + (r.from ? performance.now() - r.from : 0)) / 1000;
      const noPicture = /mp4/.test(recType) && secs > 3 && blob.size / secs < REC_NO_PICTURE;
      if (noPicture && REC_WEBM) { try { localStorage.setItem('ct.recwebm', '1'); } catch (e) { /* storage is optional */ } recType = REC_WEBM; }
      finishClip(blob).then((b) => saveClip(b, noPicture && REC_WEBM));
    };
    mr.start(1000);
    recFrame();
    recRain();
    updateRecUi();
    return true;
  }
  // each frame drawn is copied to the clip
  // (called straight after the frame is drawn, while the 3D view's picture is still there)
  function recFrame() {
    if (!rec || rec.mr.state !== 'recording') return;
    const { cx, copy } = rec, w = copy.width, h = copy.height;
    const d3 = renderer.shown3d && renderer.three && renderer.three.canvas;
    cx.drawImage(d3 ? renderer.three.canvas : $('court'), 0, 0, w, h);
    if (d3 && renderer.ov) cx.drawImage(renderer.ov, 0, 0, w, h);
    if (!$('end').hidden) drawEndCard(cx, w, h);
    if (rec.vtrack && rec.vtrack.requestFrame) rec.vtrack.requestFrame();
  }
  // The end screen is a page element, not the court, so the clip gets its
  // own copy of it: the result, the score and the stats table (Rahul)
  function drawEndCard(cx, w, h) {
    const k = w / Math.max(1, innerWidth), wide = w > h;
    const x0 = wide ? w * 0.55 : 0, cw = w - x0;
    const g = wide ? cx.createLinearGradient(w * 0.45, 0, w * 0.62, 0) : cx.createLinearGradient(0, h * 0.3, 0, h * 0.55);
    g.addColorStop(0, 'rgba(5,4,12,0)'); g.addColorStop(1, 'rgba(5,4,12,0.85)');
    cx.fillStyle = g;
    cx.fillRect(0, 0, w, h);
    const rows = [...$('endStats').hidden ? [] : $('endStats').rows].map((r) => [...r.cells].map((c) => c.textContent));
    const line = 22 * k, top = h - (16 + 50 + 44 + rows.length * 22 + 80) * k;
    let y = Math.max(wide ? 16 * k : h * 0.5, top);
    cx.textAlign = 'center'; cx.textBaseline = 'top';
    cx.fillStyle = '#25d9ff'; cx.shadowColor = '#25d9ff'; cx.shadowBlur = 10 * k;
    cx.font = `900 ${Math.round(32 * k)}px Tektur, sans-serif`;
    cx.fillText($('endTitle').textContent.toUpperCase(), x0 + cw / 2, y, cw - 24 * k);
    y += 46 * k;
    cx.shadowBlur = 0; cx.fillStyle = '#ffc23d';
    cx.font = `700 ${Math.round(32 * k)}px Tektur, sans-serif`;
    cx.fillText($('endScore').textContent, x0 + cw / 2, y, cw - 24 * k);
    y += 50 * k;
    // the stats: name on the left, you and them on the right
    const l = x0 + 24 * k, c1 = x0 + cw * 0.62, c2 = x0 + cw * 0.84;
    cx.font = `500 ${Math.round(14 * k)}px "Chakra Petch", sans-serif`;
    rows.forEach((r, i) => {
      cx.fillStyle = i ? '#eae6ff' : 'rgba(234,230,255,0.6)';
      cx.textAlign = 'left'; cx.fillText(r[0] || '', l, y, c1 - l - 40 * k);
      cx.textAlign = 'center';
      if (r.length === 2) cx.fillText(r[1], (c1 + c2) / 2, y);
      else { cx.fillText(r[1] || '', c1, y); cx.fillText(r[2] || '', c2, y); }
      y += line;
    });
  }
  function stopRec() {
    if (!rec) return;
    const r = rec;
    rec = null;
    try { r.mr.stop(); } catch (e) { /* already stopped */ }
    updateRecUi();
  }
  // a paused game (or one the phone has put away) isn't filmed
  function holdRec(hold) {
    if (!rec) return;
    try {
      if (hold && rec.mr.state === 'recording') { rec.mr.pause(); rec.ran += performance.now() - rec.from; rec.from = 0; }
      else if (!hold && rec.mr.state === 'paused') { rec.mr.resume(); rec.from = performance.now(); }
    } catch (e) { /* the clip carries on as it was */ }
  }
  // to the share sheet where there is one (straight to Photos, YouTube or a
  // chat), otherwise into Downloads
  // A recorder writes the clip as it goes, in pieces, so the file has no
  // proper length or index: a phone's gallery showed 3 s with no picture
  // and YouTube refused it (Rahul). Mediabunny (vendor/mediabunny, MPL-2.0,
  // fetched only now, kept for offline after) copies it into a normal file
  // with its index up front, without encoding it again. If that fails, the
  // clip is saved as it came.
  function finishClip(blob) {
    return import('../vendor/mediabunny/mediabunny.min.mjs').then(async (mb) => {
      const mp4 = /mp4/.test(blob.type);
      const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS });
      const output = new mb.Output({
        format: mp4 ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat(),
        target: new mb.BufferTarget(),
      });
      const job = await mb.Conversion.init({ input, output });
      if (!job.isValid) throw new Error('clip not convertible');
      await job.execute();
      return new Blob([output.target.buffer], { type: mp4 ? 'video/mp4' : 'video/webm' });
    }).catch(() => blob);
  }
  function saveClip(blob, noPicture) {
    const d = new Date(), two = (n) => String(n).padStart(2, '0');
    const name = `cyberpunk-tennis-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}.${/mp4/.test(blob.type) ? 'mp4' : 'webm'}`;
    const download = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    };
    let file = null;
    try { file = new File([blob], name, { type: blob.type }); } catch (e) { /* old browser */ }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch((e) => { if (!e || e.name !== 'AbortError') download(); });
    } else download();
    if (game && $('menu').hidden) showMsg('Clip saved', noPicture ? 'This phone lost the picture: the next clip records as WebM' : '', noPicture ? 'warn' : 'good');
  }

  function playSample(t, buf, vol, rate, dest) {
    const src = audio.createBufferSource(), gn = audio.createGain();
    src.buffer = buf; src.playbackRate.value = rate;
    gn.gain.value = vol * SFX_GAIN;
    src.connect(gn).connect(dest);
    src.start(t);
  }
  // A ball into the net: the recording, louder and a touch brighter the
  // harder it went in.
  function netSound(t, d, dist, bus) {
    const takes = (samples.net || []).filter(Boolean);
    const pace = CT.clamp(((d.kmh || 90) - 40) / 120, 0, 1);
    const v = (1 - dist * 0.5) * (0.5 + pace * 0.6);
    if (!takes.length) { noisy(t, 0.08, 0.05 * v, 'lowpass', 900, 0.7, bus); return; }
    playSample(t, takes[netTake++ % takes.length], 0.11 * v, 0.94 + pace * 0.12, bus);
  }
  function thump(t, f0, f1, dur, vol, dest) {
    const o = audio.createOscillator(), gn = audio.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    gn.gain.setValueAtTime(vol * SFX_GAIN, t);
    gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(gn).connect(dest);
    o.start(t); o.stop(t + dur + 0.02);
  }
  // a lowpass for distance, feeding the limiter
  // (made once per step of distance and kept: fewer new nodes per sound,
  // which keeps the audio, the rain above all, from stuttering on a phone)
  const DIST_STEPS = 8, distBuses = [];
  function distBus(t, dist) {
    const i = Math.round(CT.clamp(dist, 0, 1) * DIST_STEPS);
    let lp = distBuses[i];
    if (!lp) {
      lp = distBuses[i] = audio.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 7500 - (i / DIST_STEPS) * 4500;
      lp.connect(master);
    }
    return lp;
  }
  function distFrom(y) {
    const base = me === 0 ? -CT.COURT.HL : CT.COURT.HL;
    return Math.min(1, Math.abs(y - base) / (2 * CT.COURT.HL));
  }
  // the game's sounds, in every mode (Rahul, 2026-11-24: only the zen ones,
  // no neon blips): a real racket and ball, a net, quiet chimes for points
  // Settings rows with a few choices (theme, graphics, view...): the picked
  // one shows between ‹ and ›, which press the row's hidden choice buttons
  // in turn, so each choice still goes through that button's own handler.
  // A tap on the row itself steps forward.
  function pickRows() {
    document.querySelectorAll('#settings .srow.choice, #pauseMenu .srow.choice').forEach((row) => {
      const seg = row.querySelector('.seg');
      const name = row.querySelector('span').textContent;
      const arrow = (text, label) => {
        const b = document.createElement('button');
        b.textContent = text; b.setAttribute('aria-label', label + ' ' + name.toLowerCase());
        return b;
      };
      const box = document.createElement('div'), prev = arrow('‹', 'Previous'), val = document.createElement('b'), next = arrow('›', 'Next');
      box.className = 'pickval';
      val.setAttribute('aria-live', 'polite');
      box.append(prev, val, next);
      row.append(box);
      const show = () => { const on = seg.querySelector('[aria-pressed="true"]'); val.textContent = on ? on.textContent : ''; };
      const step = (d) => {
        const opts = [...seg.querySelectorAll('button')].filter((b) => !b.disabled && !b.hidden);
        if (!opts.length) return;
        const i = opts.findIndex((b) => b.getAttribute('aria-pressed') === 'true');
        opts[(Math.max(0, i) + d + opts.length) % opts.length].click();
        show();
      };
      prev.addEventListener('click', (e) => { e.stopPropagation(); step(-1); });
      next.addEventListener('click', (e) => { e.stopPropagation(); step(1); });
      // (the hidden buttons' own clicks bubble up here too: not a row tap)
      row.addEventListener('click', (e) => { if (!e.target.closest('.seg, .pickval button')) step(1); });
      new MutationObserver(show).observe(seg, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] });
      show();
    });
  }

  // how hard a shot was struck, 0 (60 km/h or less) to 1 (180 km/h)
  function hitPace(d) { return Math.max(0, Math.min(1, ((d.kmh || 90) - 60) / 120)); }
  // the slowest winner that gets the ball cam
  const BALLCAM_KMH = 100;
  function realSfx(kind, d) {
    if (!audio || muted) return;
    try {
      const t = audio.currentTime;
      if (kind === 'hit') {
        // the striker's end; faster swings crack brighter and louder
        const s = placeAt(t, soundAt(d));
        const dist = s ? s.dist : d.side === me ? 0 : 1;
        const pace = hitPace(d);
        const v = (1 - dist * 0.55) * (0.6 + pace * 0.5);
        const bus = s ? s.dest : distBus(t, dist);
        // recorded: a serve's take for a serve, smash or power shot, a slice's
        // for a slice, a groundstroke's for the rest; a harder hit plays a
        // touch faster, so a little brighter
        const set = /serve|overhead|power|jump/.test(d.kind) ? 'serve' : d.spin === 'Slice' ? 'slice' : 'hit';
        const rec = realSounds && nextTake(set);
        if (rec) { playSample(t, rec, 0.16 * v, 0.95 + pace * 0.1, bus); return; }
        noisy(t, 0.035 + pace * 0.02, 0.11 * v, 'bandpass', 1500 + pace * 900, 1.2, bus);   // string crack
        noisy(t, 0.012, 0.08 * v, 'highpass', 4000, 0.7, bus);                                // the first click
        thump(t, 320 + pace * 120, 150, 0.06, 0.09 * v, bus);                                 // ball and frame
        if (d.perfect) thump(t, 1150, 1100, 0.09, 0.012 * v, bus);                           // sweet-spot ring
      } else if (kind === 'bounce') {
        const s = placeAt(t, soundAt(d, true));
        const dist = s ? s.dist : distFrom(d.y);
        const v = 1 - dist * 0.6;
        const bus = s ? s.dest : distBus(t, dist);
        const rec = realSounds && nextTake('bounce');
        if (rec) { playSample(t, rec, 0.12 * v, 1, bus); return; }
        noisy(t, 0.03, 0.06 * v, 'lowpass', 1400, 0.8, bus);
        thump(t, 170, 90, 0.05, 0.08 * v, bus);
      } else if (kind === 'net') {
        const s = placeAt(t, soundAt(d));
        const dist = s ? s.dist : 0.5;
        netSound(t, d, dist, s ? s.dest : distBus(t, dist));
      } else if (kind === 'fault') {
        thump(t, 330, 300, 0.35, 0.03, master);
      } else if (kind === 'won') {
        // a soft rising chime in the zen track's key, ringing longer for a
        // game or the set
        const big = d.result === 'match' || d.result === 'set' ? 2 : d.result === 'game' ? 1 : 0;
        thump(t, 440, 440, 0.6, 0.02, master);
        thump(t + 0.14, 659, 659, 0.8 + big * 0.4, 0.018, master);
      } else if (kind === 'lost') {
        // a quiet falling tone, nothing more
        thump(t, 330, 330, 0.5, 0.018, master);
        thump(t + 0.16, 262, 250, 0.7, 0.016, master);
      }
    } catch (e) { /* audio is optional */ }
  }

  // ---------------- HUD ----------------
  function showMsg(text, sub, tone) {
    const el = $('msg');
    el.querySelector('.big').textContent = text;
    el.querySelector('.sub').textContent = sub || '';
    el.dataset.tone = tone || 'neutral';
    // in a lesson it sits low, by the player, where the eyes are
    el.classList.toggle('low', !!tut || demo);
    el.hidden = false;
    el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    msgTimer = 1.6;
  }

  // What you just hit, as a row of chips. A part is a string, or
  // { text, cls: 'good' | 'bad', ms: timing error for the early/late meter }.
  const METER_MS = 120;   // the meter's full width is this far early to this far late
  function showShot(parts) {
    const el = $('shot');
    el.textContent = '';
    for (const part of parts) {
      if (!part) continue;
      const chip = document.createElement('span');
      if (part.cls) chip.className = part.cls;
      if (typeof part.ms === 'number') {
        const m = document.createElement('span'), tick = document.createElement('i');
        m.className = 'meter';
        tick.style.left = (50 + 50 * CT.clamp(part.ms / METER_MS, -1, 1)) + '%';
        m.append(tick);
        m.style.cssText = 'border:0;padding:0';
        chip.append(m);
      }
      chip.append(part.text || part);
      el.append(chip);
    }
    el.hidden = false;
    shotTimer = 3.2;
  }

  function setHint(text, tip) { const el = $('hint'); el.textContent = text; el.classList.toggle('tip', !!tip); }
  // the ghost finger: 'tap', 'swipe' or nothing
  // (a swipe can also be one of the lesson gestures: 'left', 'right', 'down',
  // 'short', 'lob' or 'smash'; 'swipe' and 'up' are a plain swipe up)
  let ghostKind = null;
  function setGhost(kind) {
    const el = $('ghost');
    el.hidden = !kind;
    ghostKind = kind === 'swipe' ? (game && game.phase === 'toss' ? 'serve' : 'up') : kind;
    el.className = kind ? (ghostKind === 'move' ? 'g-tap g-move' : 'g-' + ghostKind) : '';
    if (!kind || kind === 'tap') el.removeAttribute('style');
    else placeGhost();
  }
  // Each frame, the finger's swipe is laid over the court the way the game
  // reads it: from the player towards where the shot should go (a swipe
  // aims from the ball along its direction on screen). A slice is swiped
  // the other way (down and mirrored), so it runs back from that target.
  // A serve aims at the middle of its box when swiped straight up, and a
  // slant takes it towards a sideline, so its finger goes straight up
  // (pointed at the box on screen, it served wide of it).
  const GHOST_GO = {
    up: [0, 0.8], left: [-0.75, 0.85], right: [0.75, 0.85], down: [0, 0.8],
    short: [0, 0.35], lob: [0, 0.85], smash: [0, 0.8],
  };
  // How long the finger's swipe is, in screens (the short side), and how
  // fast it goes: the length is the depth the game reads from a swipe (40%
  // of the screen or more is to the baseline, CT.Input), and the flick
  // takes 13% of the finger's loop (index.html ghostFlick), so it's a drive
  // at a bit over half pace, not a lob; a smash, on a shorter loop, a
  // harder flick still. The lob alone is slow and long.
  const GHOST_LEN = { short: 0.12, lob: 0.32 }, GHOST_FLICK = 0.44;
  // Where the ball coming to you will be met (worked out once a shot), or null.
  let meet = { g: null, t: -1, at: null };
  function ghostMeet() {
    const b = game.ball;
    if (!b.active || b.lastHitter === me || b.lastHitter < 0) return null;
    if (meet.g !== game || meet.t !== game.lastHitT) meet = { g: game, t: game.lastHitT, at: CT.predictCross(game, game.players[me], 3) };
    return meet.at;
  }
  function placeGhost() {
    const el = $('ghost');
    if (el.hidden || !ghostKind || ghostKind === 'tap' || !game || !renderer.cam) return;
    const p = game.players[me], C = CT.COURT;
    // the move lesson: a tap where the fed ball is going to bounce, while
    // it's on its way (between feeds, nothing)
    if (ghostKind === 'move') {
      const L = game.predLand, b = game.ball;
      const Q = L && b.active && b.lastHitter !== me ? CT.project(renderer, L.x, L.y, 0) : null;
      el.style.cssText = Q && !Q.behind ? `left:${Q.x.toFixed(1)}px;top:${(Q.y - 32).toFixed(1)}px;bottom:auto;margin-left:-22px` : 'display:none';
      return;
    }
    const dim = Math.min(innerWidth, innerHeight);
    const len = Math.round(dim * (GHOST_LEN[ghostKind] || GHOST_FLICK));
    // where it should land: a share of the half width, and of the way from
    // the net to the far baseline
    const go = GHOST_GO[ghostKind] || GHOST_GO.up;
    const tx = go[0] * C.SW, ty = p.fwd * go[1] * C.HL;
    const A = CT.project(renderer, p.x, p.y, 0), B = CT.project(renderer, tx, ty, 0);
    // (aimed from where the ball will be met, as the swipe is: from the
    // player's feet, a forehand's finger pointed straight went to the sideline)
    const c = ghostMeet(), M = c ? CT.project(renderer, c.x, c.y, 0) : A;
    let dx, dy;
    if (ghostKind === 'serve') { dx = 0; dy = -1; }
    else if (M.behind || B.behind) {
      // (first person: the player's feet are below the screen, and the game
      // reads a swipe's angle there: straight up is the middle, AIM_FULL off
      // it the sideline, as computeShot takes it)
      const a = CT.AIM_FULL * CT.clamp(p.fwd * tx / (C.SW - 0.45), -1, 1);
      dx = Math.sin(a); dy = -Math.cos(a);
    } else { dx = B.x - M.x; dy = B.y - M.y; }
    const n = Math.hypot(dx, dy) || 1;
    dx /= n; dy /= n;
    if (ghostKind === 'down') { dx = -dx; dy = -dy; }
    const rot = (Math.atan2(dx, -dy) * 180 / Math.PI).toFixed(1);
    // (first person: where it sits by default, low on the right)
    if (A.behind) { el.style.cssText = `--len:${len}px;--rot:${rot}deg`; return; }
    // start beside the player, a little to the side, clear of the ball
    let sx = A.x + dim * 0.16, sy = A.y - dim * 0.04;
    // (a slice comes down onto the player's level, clear of the hint below)
    if (ghostKind === 'down') { sx -= dx * len; sy -= dy * len; }
    el.style.cssText = `left:${sx.toFixed(1)}px;top:${(sy - len - 14).toFixed(1)}px;bottom:auto;margin-left:-22px;--len:${len}px;--rot:${rot}deg`;
  }
  // In a lesson the finger shows its swipe until a good rep, and again after
  // each miss.
  function showSwipe(L, on) {
    if (!tut) return;
    tut.ghost = on && !!L.swipe;
    hintForState();
  }

  // The HUD is refreshed every frame, but only what changed is written: a
  // DOM write each frame makes the browser restyle the HUD each frame too.
  const hudCache = new Map();
  function put(el, key, value, write) {
    const k = el.id + '|' + key;
    if (hudCache.get(k) === value) return;
    hudCache.set(k, value);
    write(value);
  }

  function updateHud() {
    const m = game.match;
    const srv = game.phase === 'preServe' || game.phase === 'toss' ? game.server : CT.currentServer(m);
    // with the scoreboard off its rows aren't kept up to
    // date (put() writes whatever changed once it shows again)
    const rows = !boardScore();
    for (const side of rows ? [0, 1] : []) {
      const p = game.players[side];
      const row = $('row' + (side === me ? 0 : 1));
      const q = (sel) => row.querySelector(sel);
      // online, the other player's own name if they've set one
      const opp = side !== me && net && net.opp && net.opp.name;
      put(row, 'name', (opp || p.ch.name) + (side === me ? ' (you)' : '') + (p.stamina < 35 ? ' · tired' : ''), (v) => { q('.name').textContent = v; });
      // One cell per set: the sets already played, then this set's games
      // (once the match is over, just the sets). A tiebreak match has no
      // games, only its points.
      const f = CT.matchFormat(m);
      // [class, games, the tiebreak's points if it was lost in one]
      const cells = f === 'tb' ? [] : CT.setScores(m, side).map((x, i, all) => {
        if (!m.over && i === all.length - 1) return ['now', x[0]];
        return [x[0] > x[1] ? 'done won' : 'done', x[0], ...(x.length > 2 && x[0] < x[1] ? [x[2]] : [])];
      });
      put(row, 'games', cells.join(' '), () => {
        const el = q('.games');
        el.textContent = '';
        for (const [cls, games, tb] of cells) {
          const cell = document.createElement('span');
          cell.className = cls;
          cell.textContent = games;
          if (tb !== undefined) { const sup = document.createElement('sup'); sup.textContent = tb; cell.append(sup); }
          el.append(cell);
        }
      });
      put(row, 'pts', m.over ? '' : CT.pointLabel(m, side), (v) => { q('.pts').textContent = v; });
      put(row, 'serve', srv === side && !m.over ? 'visible' : 'hidden', (v) => { q('.serve').style.visibility = v; });
      put(row, 'stam', p.stamina.toFixed(1) + '%', (v) => { q('.stam-fill').style.width = v; });
      put(row, 'tired', p.stamina < 35, (v) => row.classList.toggle('tired', v));
      put(row, 'cap', p.cap.toFixed(1) + '%', (v) => { q('.stam-cap').style.left = v; });
      // (two of the same character: the other one's row turns gold, to tell them apart)
      const twin = side !== me && p.ch.id === game.players[me].ch.id;
      put(row, 'pc', twin ? '#ffc23d' : p.ch.colors.glow, (v) => row.style.setProperty('--pc', v));
    }
    let call = CT.matchCallout(m) || (m.firstServe ? '' : 'Second serve');
    // the serve clock shows for its last 10 seconds
    if (game.serveClock && game.phase === 'preServe') {
      const left = game.serveClock - game.serveWait;
      if (left <= 10) call = 'Serve clock ' + Math.max(0, Math.ceil(left)) + (call ? ' · ' + call : '');
    }
    if (tut && tut.practice) call = `${tut.practice.title} · ${tut.made} of ${tut.tried} in` + (tut.best >= 3 ? ` · best ${tut.best} in a row` : '');
    else if (tut) { const L = LESSONS[tut.i]; call = `Lesson ${tut.i + 1}/${LESSONS.length} · ${L.title} · ${Math.min(tut.done, L.need)}/${L.need}`; }
    if (rows) put($('callout'), 'text', call, (v) => { $('callout').textContent = v; });
    if (boardScore()) {
      const opp = 1 - me;
      CT.showScore(renderer, {
        text: CT.pointLabel(m, me) + '–' + CT.pointLabel(m, opp),
        label: (CT.matchFormat(m) === 'tb' ? '' : CT.matchScoreText(m, me)) + (call ? (CT.matchFormat(m) === 'tb' ? '' : ' · ') + call.toUpperCase() : ''),
        server: m.over ? -1 : srv === me ? 0 : 1,
      });
    }
  }

  // Hints, Scoreboard and Timing circle apply to matches, not the tutorial
  // (its lessons live in the hints) or the rally behind the menu.
  function matchView() { return !!game && !tut && $('menu').hidden; }
  function hidden(k) { return !shown[k] && matchView(); }
  function boardScore() { return hidden('board'); }
  function applyShown() {
    document.body.classList.toggle('nohints', hidden('hints'));
    document.body.classList.toggle('noboard', boardScore());
    document.body.classList.toggle('nocambtn', hidden('cambtn'));
    updateRecUi();
    CT.setGuides(renderer, { ring: !hidden('ring'), feet: !hidden('feet') });
    if (!boardScore()) CT.showScore(renderer, null);
    if (game) { updateHud(); layout(); }
  }

  function hintForState() {
    if (!game) return;
    const humanServing = game.server === me;
    // new players, and the tutorial's serve lesson, get the gesture shown
    const coach = (!seen && !tut) || (tut && lesson().serve);
    // the first point: the hand on every ball coming to you as well
    if (demo && game.phase === 'rally' && game.ball.lastHitter !== me && game.ball.lastHitter >= 0) {
      setGhost('up'); setHint('Swipe up as the ring around the ball closes'); return;
    }
    if (tut && !lesson().serve) setGhost(tut.ghost ? lesson().swipe : null);
    else setGhost(coach && humanServing && game.control[me] === 'human' ? (game.phase === 'preServe' ? 'tap' : game.phase === 'toss' ? 'swipe' : null) : null);
    if (tut) { setHint(lesson().hint); return; }
    if (game.phase === 'preServe') setHint(humanServing ? 'Tap to toss the ball' : autoMove ? 'Get ready to return' : 'Tap the court to move into position');
    else if (game.phase === 'toss' && humanServing) setHint('Swipe up as the ball tops out in the ring');
    else if (game.phase === 'rally') setHint(autoMove ? 'Swipe as the ring closes. Tap to reposition' : 'Tap to move. Swipe as the ring closes');
  }

  // ---------------- game events ----------------
  // the sky billboard's word for a point, by how it ended
  const BOARD_WORDS = { Ace: ['YEAH!!', '#e4ff4a'], Winner: ['OMG!!', '#e4ff4a'], Out: ['OOPS', '#ff3f6c'], Net: ['OOPS', '#ff3f6c'], 'Double fault': ['OOPS', '#ff3f6c'] };
  // an ace or winner hit past you isn't cheered
  const BOARD_BEATEN = ['OUCH', '#ff3fb4'];
  const LONG_RALLY = 8;   // shots in a rally that get a WOW
  let rallyShots = 0;
  // Rain 3D's storm follows the play: a winner or ace brings lightning (closer
  // for an ace, a smash or a power shot) and builds the clouds, an unforced
  // error only rumbles (render.js stormEvent)
  let lastHit = null;
  // (atHit: the strike and its crack land on the racket's hit, with no
  // sound-travel delay, as if the shot itself set off the thunder)
  function stormStrike(near, atHit) {
    loadThunder();
    const dist = CT.stormEvent(renderer, 'strike', near, atHit);
    thunder(atHit ? 0 : dist);
    // (the first one brings the rain, after its thunder)
    const st = renderer.storm;
    if (st && st.rainFrom) setTimeout(updateRain, Math.max(0, st.rainFrom * 1000 - performance.now()) + 50);
  }
  function stormPoint(d) {
    if (theme !== 'rain' || !stormOn) return;
    loadThunder();
    const h = lastHit || {};
    lastHit = null;
    if (d.text === 'Ace' || d.text === 'Winner') {
      // (a winner shown on the ball cam already had its lightning as it was hit)
      if (!h.struck) stormStrike(d.text === 'Ace' ? 0.75 : /overhead|power/i.test(h.kind || '') ? 1 : CT.clamp(((h.kmh || 90) - 70) / 90, 0.15, 0.7));
      return;
    }
    CT.stormEvent(renderer, 'point');
    // (a miss under pressure, stretched, jammed or on the run, is forced: no rumble)
    const unforced = d.text === 'Double fault' || ((d.text === 'Out' || d.text === 'Net') && h.kind && h.kind !== 'serve' && !h.stretched && !h.note);
    if (unforced) rumble();
  }
  // Close calls go up on the billboard as a close-up of the ball's mark
  // against the line: outs that missed by up to CLOSE_OUT (m), ins that kept no more
  // than CLOSE_IN of the ball on the line. They stay up over the point's word.
  const CLOSE_OUT = 0.3, CLOSE_IN = 0.05;
  let lineCallShown = false;

  // Achievements go up on the billboard after the point's word, one at a time.
  // Parallel Parking goes up straight away, while the opponent is in the bays.
  // Either way the sign is held for them: point words, WOW and line calls
  // don't replace an achievement that's still up.
  const ACH_DELAY = 1.3, ACH_SECS = 2.4, ANIM_SECS = 3.4;
  let achQueue = [], achFreeAt = 0, achNew = [];
  // what an animation shows, by achievement: Rocket Serve's speed
  const achData = {};
  let lastTotals = null, lastOppTotals = null;   // the finished match's stats (yours, theirs), for the end screen
  function track(type, d) {
    if (!tracker || (type !== 'point' && type !== 'hit' && type !== 'parked')) return;
    const res = tracker[type](d);
    if (oppTracker) CT.recordOppStats(ach, oppTracker[type](d), tracker.mode);
    const fresh = CT.recordAchievements(ach, res, tracker.mode);
    achNew.push(...fresh);
    if (res.over) { lastTotals = res.over.totals; lastOppTotals = oppTracker && oppTracker.state().totals; }
    if (res.over && game) {
      CT.addHistory({ at: Date.now(), mode: tracker.mode, me: game.players[me].ch.id, opp: game.players[1 - me].ch.id,
        won: res.over.won, games: res.over.games, tiebreak: res.over.tiebreak, format: res.over.format, sets: res.over.sets, totals: res.over.totals, oppTotals: oppTracker && oppTracker.state().totals });
    }
    if (res.earned.includes('rocket')) achData.rocket = { kmh: res.best.fastestServe };
    const show = res.earned.filter((id) => fresh.includes(id) || !CT.achievement(id).common);
    if (!show.length) return;
    const now = performance.now() / 1000;
    if (announcer) show.forEach((id) => loadVoice(CT.achievement(id).name));
    if (type === 'parked') { achQueue.unshift(...show); achFreeAt = Math.min(achFreeAt, now); return; }
    if (!achQueue.length) achFreeAt = Math.max(achFreeAt, now + ACH_DELAY);
    achQueue.push(...show);
  }
  function showAchievements(now) {
    if (!achQueue.length || now < achFreeAt) return;
    const a = CT.achievement(achQueue.shift());
    // a few have their own animation on the sign, which runs a little longer
    const anim = CT.BOARD_ANIMS.includes(a.id), secs = anim ? ANIM_SECS : ACH_SECS;
    CT.showBillboard(renderer, a.name.toUpperCase(), a.pro ? '#ffc23d' : '#25d9ff', secs, anim ? a.id : null, achData[a.id], true);
    announce(a.name);
    achFreeAt = now + secs;
  }

  // Who a player is in the point and end messages: a friend's own name, or
  // the character's. Online both can play the same character, and "Octopus
  // wins the point" would then say nothing, so it's You and Your opponent.
  function callName(side) {
    const opp = side !== me && net && net.opp && net.opp.name;
    if (opp) return opp;
    if (game.players[0].ch.id === game.players[1].ch.id) return side === me ? 'You' : 'Your opponent';
    return game.players[side].ch.name;
  }
  // callName with its verb: says(side, 'wins') is "Octopus wins" or "You win"
  const says = (side, verb) => { const n = callName(side); return n === 'You' && side === me ? 'You ' + verb.replace(/s$/, '') : n + ' ' + verb; };

  function onEvent(type, d) {
    track(type, d);
    if (type === 'point' && canSave) saveMatch();
    if (type === 'hit') {
      // the first point: say it big as each ball comes back to you
      if (demo && d.side !== me) showMsg('Swipe up', 'As the ring around the ball closes', 'neutral');
      lineCallShown = false;
      rallyShots = d.kind === 'serve' ? 1 : rallyShots + 1;
      lastHit = d;
      if (!tut && (rallyShots === LONG_RALLY || (d.perfect && d.side === me && /power|overhead|jump/i.test(d.kind)))) CT.showBillboard(renderer, 'WOW', '#ff3fb4', 1.8);
      realSfx('hit', d);
      CT.impact(renderer, d);
      // a fast winner the other player can't get to: ride behind the ball
      if (ballCamOn && d.side === me && d.unreachable && d.kmh >= BALLCAM_KMH && !tut && !demo) {
        CT.ballCam(renderer, true);
        // in Rain 3D the storm strikes as the winner leaves the racket, not
        // when the point is over (Rahul), close by: it's a big one
        if (theme === 'rain' && stormOn && renderer.fx && renderer.fx.hero) {
          d.struck = true;
          stormStrike(d.kind === 'serve' ? 0.75 : /overhead|power|jump/i.test(d.kind) ? 1 : CT.clamp((d.kmh - 70) / 90, 0.4, 0.8), true);
        }
      }
      if (d.side === me) {
        const kind = { fh: 'Forehand', bh: 'Backhand' }[d.wing];
        const label = d.kind === 'serve' ? 'Serve' : d.kind === 'overhead' ? 'Overhead' : d.kind === 'volley' ? kind + ' volley' : d.kind === 'power' ? 'Power ' + kind.toLowerCase() : d.kind === 'jump' ? 'Jumping ' + kind.toLowerCase() : d.kind === 'powerVolley' ? 'Power ' + kind.toLowerCase() + ' volley' : kind;
        const timing = d.perfect ? 'Perfect timing'
          : d.note && Math.abs(d.errMs) < 15 ? d.note
          : (d.errMs > 0 ? 'Late ' : 'Early ') + Math.abs(d.errMs) + ' ms' + (d.note ? ' · ' + d.note : '');
        showShot([label, { text: timing, ms: d.perfect ? 0 : d.errMs, cls: d.perfect ? 'good' : '' }, d.overhit && { text: 'Overhit', cls: 'bad' }, d.gassed && { text: 'Out of breath', cls: 'bad' }, d.kmh + ' km/h', d.spin, d.curve]);
        // (kept short: a light tick for a touch shot, a firmer one for a big hit)
        if (haptics) buzz(Math.round(8 + 14 * hitPace(d)));
      }
      hintForState();
    } else if (type === 'bounce') {
      realSfx('bounce', d);
      if (net && net.role === 'guest') game.marks.push({ x: d.x, y: d.y, age: 0 });
    } else if (type === 'lineCall') {
      if (d.m > CLOSE_OUT || d.m < -CLOSE_IN) return;
      CT.showLineCall(renderer, d, 3);
      lineCallShown = true;
    } else if (type === 'net') {
      realSfx('net', d);
    } else if (type === 'whiff') {
      if (d.side === me) showShot([{ text: d.reason, cls: 'bad' }]);
    } else if (type === 'fault') {
      if (boardScore() || hidden('hints')) CT.showBillboard(renderer, d.text === 'Net' || d.text === 'Serve clock' ? d.text.toUpperCase() : 'FAULT', '#ffc23d', 1.6);
      showMsg(d.text === 'Net' || d.text === 'Serve clock' ? d.text : 'Fault', 'Second serve', 'warn');
      say([umpUrl(d.text === 'Serve clock' ? 'time-violation' : 'fault')], 0.4);
      realSfx('fault', d);
    } else if (type === 'point') {
      if (tut) { onDrill({ ok: d.winner === me, text: d.winner === me ? 'Point' : d.text }); updateHud(); return; }
      const youWon = d.winner === me;
      if (demo) {
        CT.stopGame(game);
        setGhost(null); setHint('');
        showMsg(d.text, youWon ? 'Your point' : says(d.winner, 'wins') + ' the point', youWon ? 'good' : 'bad');
        realSfx(youWon ? 'won' : 'lost', d);
        stormPoint(d);
        const g = game;
        setTimeout(() => { if (game === g && !tut) demoOver(youWon); }, 1800);
        return;
      }
      let sub = says(d.winner, 'wins') + ' the point';
      if (d.result === 'game') sub = says(d.winner, 'takes') + ' the game';
      if (d.result === 'set') sub = says(d.winner, 'takes') + ' the set ' + CT.setScores(game.match, d.winner).slice(-2)[0].slice(0, 2).join('–');
      if (d.result === 'match') sub = says(d.winner, 'wins') + ' the ' + FORMAT_PRIZE[d.format];
      showMsg(d.text, sub, youWon ? 'good' : 'bad');
      const word = !youWon && (d.text === 'Ace' || d.text === 'Winner') ? BOARD_BEATEN : BOARD_WORDS[d.text];
      // a tip while the next point is set up, for a new player's first points
      setGhost(null);
      if (!seen && !net && d.result !== 'match' && tipNo < TIPS.length * 2) setHint(TIPS[tipNo++ % TIPS.length], true);
      if (word && !lineCallShown) CT.showBillboard(renderer, word[0], word[1], 2.6);
      umpirePoint(d);
      realSfx(youWon ? 'won' : 'lost', d);
      stormPoint(d);
      updateHud();
    } else if (type === 'serveReady') {
      lineCallShown = false;
      warmVoice();
      updateHud();
      hintForState();
    } else if (type === 'matchOver') {
      endMatch(d.winner);
    } else if (type === 'toss') {
      hintForState();
    } else if (type === 'drill') {
      if (tut) onDrill(d);
    }
  }

  // A match left before the end goes in the history as retired, with the
  // score and stats so far (why: me, opp, lost or replaced). A CPU match
  // quit from the pause menu stays saved to resume, so it only retires
  // when a new match replaces it; an online one retires when it's left.
  function retiredEntry(why, mode, myId, oppId, m, side, totals, oppTotals) {
    if (!m || m.over || !totals || !totals.played) return;
    const o = 1 - side, inGame = m.tiebreak || m.points[0] + m.points[1];
    CT.addHistory({ at: Date.now(), mode, me: myId, opp: oppId, won: false, retired: why,
      games: [m.games[side], m.games[o]], tiebreak: null, format: CT.matchFormat(m), sets: CT.setScores(m, side),
      score: inGame ? (m.tiebreak ? [m.points[side], m.points[o]] : [CT.pointLabel(m, side), CT.pointLabel(m, o)]) : null, totals, oppTotals });
  }
  function retireMatch(why) {
    // a rated match left part way: whoever left loses it, unless it's left
    // before the first point or the link dropped (nobody can tell whose fault)
    const played = !!(tracker && tracker.state().totals.played);
    if (net) CT.Rating.settle(!played || why === 'lost' ? null : why === 'opp' ? 1 : 0);
    if (tracker && game && !tut) retiredEntry(why, tracker.mode, game.players[me].ch.id, game.players[1 - me].ch.id, game.match, me, tracker.state().totals, oppTracker && oppTracker.state().totals);
    tracker = null; oppTracker = null;
  }
  function retireSaved() {
    const s = loadSaved();
    if (s) retiredEntry('replaced', s.level, s.p0, s.p1, s.game.match, 0, s.tracker && s.tracker.totals, s.oppTracker && s.oppTracker.totals);
  }

  function saveMatch() {
    if (game.match.over) { clearSaved(); return; }
    const s = { p0: game.players[0].ch.id, p1: game.players[1].ch.id, level: savedLevel,
      game: CT.saveGameState(game), tracker: tracker && tracker.state(), oppTracker: oppTracker && oppTracker.state() };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch (e) { /* storage is optional */ }
  }
  function clearSaved() {
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* storage is optional */ }
  }
  function loadSaved() {
    try {
      const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (CT.validSave(s)) return s;
    } catch (e) { /* storage is optional */ }
    return null;
  }
  // the Resume button on the menu, with the score of the saved match
  function showSaved() {
    const s = loadSaved(), btn = $('resumeMatch');
    btn.hidden = !s;
    armPlay(null);
    // (with Resume above it, Play steps back: smaller and outlined)
    $('play').classList.toggle('quiet', !!s);
    if (!s) return;
    const m = s.game.match, name = (id) => CT.CHARACTERS[id].name;
    const pts = m.tiebreak ? m.points.join('–') : m.points[0] + m.points[1] ? CT.pointLabel(m, 0) + '–' + CT.pointLabel(m, 1) : '';
    const f = CT.matchFormat(m), sc = f === 'tb' ? '' : ' ' + CT.matchScoreText(m, 0) + ' ';
    $('resumeScore').textContent = [`${name(s.p0)}${sc || ' v '}${name(s.p1)}`, f === 'tb' ? ('Tiebreak ' + pts).trim() : pts, FORMAT_SHORT[f], s.level[0].toUpperCase() + s.level.slice(1)].filter(Boolean).join(' · ');
  }
  // With a match saved, a match tile takes a second tap (it would replace
  // the save): the first lights it and says so. armPlay(tile) or (null).
  let armedTile = null;
  let playTimer = 0;
  function armPlay(tile) {
    if (armedTile) armedTile.classList.remove('armed');
    armedTile = tile || null;
    if (tile) tile.classList.add('armed');
    // (said on the button itself: an extra line pushed the menu bar off a
    // short screen)
    $('playWhat').textContent = tile ? 'Tap again · replaces saved match' : playWhat();
    clearTimeout(playTimer);
    if (tile) playTimer = setTimeout(() => armPlay(null), 4000);
  }
  function resumeMatch() {
    const s = loadSaved();
    if (!s) { showSaved(); return; }
    me = 0;
    tut = null;
    savedLevel = s.level;
    canSave = true;
    // you're who you were in the saved match, so Rematch keeps it too
    pickChar(s.p0);
    beginMatch({ p0: s.p0, p1: s.p1, control: ['human', 'cpu'], autoMove: [autoMove, false], ...CT.levelOpts(s.level),
      resume: s.game, trackerState: s.tracker, oppTrackerState: s.oppTracker, mode: s.level });
  }

  function endMatch(winner) {
    if (net) { CT.Rating.settle(winner === me ? 1 : 0); net.rated = false; }
    const m = game.match;
    const score = CT.matchScoreText(m, winner), prize = FORMAT_PRIZE[CT.matchFormat(m)];
    markSeen();
    setGhost(null); setHint('');
    $('endTitle').textContent = winner === me ? `You win the ${prize}` : `${says(winner, 'wins')} the ${prize}`;
    $('end').classList.toggle('lost', winner !== me);
    $('endScore').textContent = score;
    // the match's numbers, you against them, as in pause and stats
    const t = lastTotals, tb = $('endStats');
    tb.hidden = !t;
    if (t) vsTable(tb, callName(1 - me).replace('Your opponent', 'Opponent'), matchStatRows(t, lastOppTotals));
    const fresh = achNew.map((id) => CT.achievement(id).name);
    $('endNote').textContent = fresh.length ? 'Unlocked: ' + fresh.join(', ') : '';
    $('endNote').hidden = !fresh.length;
    $('rematch').textContent = 'Rematch';
    $('end').hidden = false;
    document.body.classList.add('ended');
    leaveFullscreen();
    CT.Music.setPlaying(false);
  }

  // ---------------- input ----------------
  let touch = null;
  const SWIPE_SEEN = 24;   // px: a finger that has moved this far is swiping
  // A touch sample, timed by when the finger was there (the event's own
  // time), not by when the page got round to it: a busy frame delays the
  // handler, and timing by the handler made a fast flick read slow (the lift
  // arrived late, so the last stretch looked longer than it took), most of
  // all with the heavy graphics a fast phone gets.
  const pointOf = (e) => ({ x: e.clientX, y: e.clientY, t: e.timeStamp > 0 ? e.timeStamp : performance.now() });
  function addPoint(e) {
    const p = pointOf(e), last = touch.pts[touch.pts.length - 1];
    if (p.t < last.t) p.t = last.t;   // (never backwards, whatever the browser does)
    touch.pts.push(p);
  }
  const swipeOver = () => { if (game) game.players[me].swipeDown = game.players[me].swiping = false; };
  function onDown(e) {
    ensureAudio();
    if (audio && audio.state === 'suspended') audio.resume();
    wakeRain();
    if (!game || paused || touch) return;
    // (nothing to aim at while the rooftop loads)
    if (CT.loading3d(renderer)) { e.preventDefault(); return; }
    // (nor while the ball cam follows a winner: the point is already won)
    if (CT.ballCamOn(renderer)) { e.preventDefault(); return; }
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* capture is optional: the swipe still works without it */ }
    touch = { id: e.pointerId, pts: [pointOf(e)] };
    e.preventDefault();
  }
  function onMove(e) {
    if (!touch || e.pointerId !== touch.id) return;
    // (every sample the screen took, not just the one per frame the page
    // is handed: a fast phone samples touches at 240 Hz)
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const c of evs.length ? evs : [e]) addPoint(c);
    // (what the 3D player can see coming, js/rig3d.js: a swipe on its way
    // down is a slice, and any swipe under way will hit the toss)
    if (game) {
      const P = game.players[me], a = touch.pts[0];
      P.swipeDown = e.clientY - a.y > SWIPE_SEEN;
      P.swiping = Math.hypot(e.clientX - a.x, e.clientY - a.y) > SWIPE_SEEN;
    }
    e.preventDefault();
  }
  function onUp(e) {
    if (!touch || e.pointerId !== touch.id) return;
    addPoint(e);
    const pts = touch.pts;
    touch = null;
    swipeOver();
    e.preventDefault();
    if (net && net.held) return;   // paused for lag
    const a = pts[0], b = pts[pts.length - 1];
    const kind = CT.Input.gesture(Math.hypot(b.x - a.x, b.y - a.y), b.t - a.t);
    if (kind === 'tap') handleTap(b.x, b.y);
    else if (kind === 'swipe') handleSwipe(pts, Math.min(window.innerWidth, window.innerHeight));
  }

  const isGuest = () => !!(net && net.role === 'guest' && game && game.remote);

  function handleTap(x, y) {
    if (game.phase === 'preServe' && game.server === me) {
      if (isGuest()) send({ t: 'in', k: 'toss' }); else CT.requestToss(game, me);
      return;
    }
    const w = CT.unproject(renderer, x, y);
    if (!w) return;
    CT.requestMove(game, me, w.x, w.y);
    if (isGuest()) send({ t: 'in', k: 'move', x: w.x, y: w.y });
  }

  // Where on the far court a swipe points: follow the swipe's direction on
  // screen from the ball's shadow until it reaches the back of the court, so
  // a flick towards a corner on screen goes to that corner whatever the
  // camera's angle. Undefined (fall back to the plain angle) if it can't tell.
  function pointAt(aim) {
    const b = game.ball, fwd = game.players[me].fwd;
    if (!b.active) return undefined;
    const P = CT.project(renderer, b.pos.x, b.pos.y, 0);
    if (P.behind) return undefined;
    const g0 = CT.unproject(renderer, P.x, P.y);
    const g1 = CT.unproject(renderer, P.x + 40 * Math.sin(aim), P.y - 40 * Math.cos(aim));
    if (!g0 || !g1 || fwd * (g1.y - g0.y) < 0.05) return undefined;
    const t = (fwd * (CT.COURT.HL - 2) - g0.y) / (g1.y - g0.y);
    const x = g0.x + (g1.x - g0.x) * t;
    return Number.isFinite(x) ? x : undefined;
  }

  // A swipe becomes a shot (CT.Input.swipeToInput). `dim` is the screen's
  // short side in the same units as `pts`.
  function handleSwipe(pts, dim) {
    const at = (a) => pointAt(a);
    // In first person the ball's shadow is under or behind you when you
    // smash, and the far court is a thin strip under a sky full of ball, so
    // a smash is aimed from the way you're looking instead: straight goes
    // where the middle of the screen faces, whichever way it was swiped.
    const smashAt = (a) => {
      const x = at(a);
      return x !== undefined || renderer.view !== 'first' ? x : CT.viewAim(renderer.cam, game.players[me].fwd, a);
    };
    const input = CT.Input.swipeToInput(pts, dim, at, smashAt);
    if (SWIPE_READOUT) showSwipeReadout(pts, dim, input);
    playShot(input);
  }

  // ?swipe: what each swipe measured, in a strip at the top, so a phone's
  // swipes can be compared with another's (full pace at 3.8 screens a
  // second, overhit from 7; depth is full from 40% of the screen).
  const SWIPE_READOUT = /[?&]swipe\b/.test(location.search);
  function showSwipeReadout(pts, dim, input) {
    let el = document.getElementById('swipeReadout');
    if (!el) {
      el = document.createElement('div');
      el.id = 'swipeReadout';
      el.style.cssText = 'position:fixed;left:0;right:0;top:env(safe-area-inset-top,0);z-index:99;pointer-events:none;font:12px monospace;color:#0ff;background:rgba(0,0,0,.6);padding:4px 8px;white-space:pre';
      document.body.append(el);
    }
    const a = pts[0], b = pts[pts.length - 1], ms = Math.max(1, b.t - a.t);
    const len = Math.hypot(b.x - a.x, b.y - a.y) / dim;
    el.textContent = 'swipe ' + len.toFixed(2) + ' screens in ' + Math.round(ms) + ' ms (' + pts.length + ' pts) · screen ' + Math.round(dim) + ' px @' + devicePixelRatio.toFixed(2)
      + '\npace ' + Math.round(input.pace * 100) + '% · depth ' + Math.round(input.depth * 100) + '% · overhit ' + Math.round(input.over * 100) + '%' + (input.lob ? ' · lob' : '');
  }

  // Hit `input` (as CT.requestSwipe takes it) now, or as if `late` seconds
  // ago (a swing from the phone racquet, timed from its fastest moment).
  function playShot(input, late) {
    // the first point waits for this swipe: it's on time, whenever it comes
    if (demoFrozen) {
      const was = demoFrozen;
      demoFrozen = null; msgTimer = 0.3; demoGo = game.time + 0.4;
      if (was === 'hit') { CT.requestSwipe(game, me, input, CT.swingLead(input) * game.timeScale); return; }
    }
    const back = (late || 0) * game.timeScale;
    if (isGuest()) {
      // judge timing here, against the ball this player saw, play the shot
      // on this screen straight away, then send it to the host
      const tm = CT.swipeTiming(game, me);
      if (!tm) return;
      if (tm.whiff) { showShot(tm.whiff); return; }
      CT.predictSwipe(game, me, input, tm.err - back);
      send({ t: 'in', k: 'swipe', input, err: tm.err - back });
      return;
    }
    const tm = back > 0 ? CT.swipeTiming(game, me) : null;
    if (tm && !tm.whiff) CT.requestSwipe(game, me, input, tm.err - back);
    else CT.requestSwipe(game, me, input);
  }

  // A real swing (js/swing.js: a phone racquet, a camera) as a shot, struck
  // `late` seconds ago. Ignored while there's nothing to swing at.
  CT.realSwing = (input, late) => {
    if (!game || paused || (net && net.held) || CT.loading3d(renderer) || CT.ballCamOn(renderer)) return;
    playShot(input, late);
  };

  // ---------------- phone racquet (trial) ----------------
  // A second phone swung like a racquet (js/racquet.js). The game screen
  // (a laptop, a TV, a tablet or a phone) makes a room code; the racquet
  // phone joins it from Practice > Be the racquet. Each swing arrives as a
  // shot plus how long ago its fastest moment was, and the screen takes
  // that and half the round trip off the timing, so the ball is struck when
  // the swing was fastest. A tap on the racquet phone tosses for a serve.
  let rk = null;       // on the game screen: { code, link, linked, lag, timer, lastHeard, ms }
  let rkSide = null;   // on the racquet phone: { code, link, linked, timer, lastHeard, sensors }
  let lobbyMode = null;  // 'racquet' while the lobby screen pairs a racquet
  const RK_LOST = 4000;  // ms of silence before the link counts as lost
  // The link as a few words: direct (over the wifi) or through the relay,
  // and the round trip, e.g. 'direct 12 ms'.
  function linkText(direct, ms) {
    return (direct ? 'direct ' : 'relay ') + (Number.isFinite(ms) ? Math.round(ms) + ' ms' : '…');
  }
  function rkStatus() {
    const on = !!(rk && rk.linked);
    $('rkHost').textContent = on ? 'Unlink racquet' : 'Link a phone';
    $('rkState').textContent = on ? `Racquet linked (${linkText(rk.link.direct(), rk.ms)}). Pick a shot and swing.`
      : rk ? 'Waiting for the racquet phone…'
      : 'Swing a second phone like a racquet. Tap Link a phone here, then on that phone open the game, go to Practice and tap Be the racquet.';
  }
  function unlinkRacquet() {
    if (!rk) return;
    rk.link.send({ t: 'bye' });
    clearInterval(rk.timer);
    rk.link.close();
    rk = null;
    rkStatus();
  }
  function hostRacquet() {
    if (rk) { unlinkRacquet(); return; }
    ensureAudio();
    const code = CT.Net.makeCode();
    const p = { code, linked: false, lag: CT.Net.createLagMeter(), lastHeard: performance.now(), ms: null };
    rk = p;
    p.link = CT.Net.connect(code, 'host', (m) => onRacquetMsg(p, m), (st) => {
      if (rk !== p || p.linked || st === 'open') return;
      if (st === 'full') { unlinkRacquet(); hostRacquet(); return; }
      unlinkRacquet();
      lobbyMode = 'racquet';
      lobby(NO_SERVER, '', false, { err: true, retry: hostRacquet });
    });
    p.timer = setInterval(() => {
      if (rk !== p || !p.linked) return;
      const now = performance.now();
      p.lag.sent(now);
      p.ms = p.lastPong ? p.lag.state(now).ms : null;
      p.link.send({ t: 'ping', at: now, ms: p.ms === null ? null : Math.round(p.ms), d: p.link.direct() });
      if (!$('practice').hidden) rkStatus();
      if (now - p.lastHeard > RK_LOST) { p.linked = false; rkStatus(); showMsg('Racquet lost', 'Swipe on the screen instead', 'warn'); }
    }, CT.Net.PING_EVERY);
    lobbyMode = 'racquet';
    lobby('On the phone for your hand, open the game, go to Practice, tap Be the racquet and enter this code. Both on the same wifi is best.', code, false);
    rkStatus();
  }
  function onRacquetMsg(p, m) {
    if (rk !== p || !m) return;
    p.lastHeard = performance.now();
    if (m.t === 'hello') {
      p.link.send({ t: 'rkok' });
      if (!p.linked) {
        p.linked = true;
        rkStatus();
        if (lobbyMode === 'racquet') { lobbyMode = null; $('lobby').hidden = true; $('menu').hidden = false; showPractice(); }
        showMsg('Racquet linked', 'Pick a shot and swing', 'neutral');
      }
      return;
    }
    if (m.t === 'ping') { p.link.send({ t: 'pong', at: m.at }); return; }
    if (m.t === 'pong') { if (Number.isFinite(m.at)) { p.lag.answered(m.at, performance.now()); p.lastPong = true; } return; }
    if (m.t === 'bye') { p.linked = false; rkStatus(); return; }
    if (!p.linked || !game || paused || (net && net.held)) return;
    if (m.t === 'tap') {
      if (game.phase === 'preServe' && game.server === me) { if (isGuest()) send({ t: 'in', k: 'toss' }); else CT.requestToss(game, me); }
      return;
    }
    if (m.t === 'swing') {
      const input = CT.Input.cleanInput(m.input);
      if (!input) return;
      const ago = Number.isFinite(m.ago) ? Math.min(Math.max(m.ago, 0), 300) : 0;
      // (half the round trip is the trip here; capped, in case of a spike)
      const late = Math.min(0.3, (ago + Math.min(p.lag.state(performance.now()).ms, 300) / 2) / 1000);
      if (RK_READOUT) showRacquetReadout((typeof m.say === 'string' ? m.say.slice(0, 80) : '') + ' · ' + Math.round(late * 1000) + ' ms ago · ' + linkText(p.link.direct(), p.ms));
      CT.realSwing(input, late);
    }
  }
  // (a trial: each swing's numbers in a strip at the top of the game
  // screen, so the racquet can be tuned from real swings; ?norkinfo hides it)
  const RK_READOUT = !/[?&]norkinfo\b/.test(location.search);
  function showRacquetReadout(text) {
    let el = document.getElementById('rkReadout');
    if (!el) {
      el = document.createElement('div');
      el.id = 'rkReadout';
      el.style.cssText = 'position:fixed;left:0;right:0;top:env(safe-area-inset-top,0);z-index:99;pointer-events:none;font:12px monospace;color:#0ff;background:rgba(0,0,0,.6);padding:4px 8px;text-align:center';
      document.body.append(el);
    }
    el.textContent = 'racquet ' + text;
  }

  // The racquet phone: a dark screen that reads its motion sensors.
  function joinRacquet(code) {
    ensureAudio();
    leaveRacquet();
    const s = { code, linked: false, lastHeard: performance.now(), sensors: null };
    rkSide = s;
    s.link = CT.Net.connect(code, 'guest', (m) => {
      if (rkSide !== s || !m) return;
      s.lastHeard = performance.now();
      if (m.t === 'rkok' && !s.linked) { s.linked = true; showRacquet(); }
      else if (m.t === 'ping') {
        s.link.send({ t: 'pong', at: m.at });
        $('rkLink').textContent = 'Link to the game screen: ' + linkText(!!m.d, Number.isFinite(m.ms) ? m.ms : NaN)
          + (m.d ? '' : ' (trying for a direct link over the wifi)');
      }
      else if (m.t === 'bye') { leaveRacquet(); showMenu('The game screen unlinked the racquet.'); }
    }, (st) => {
      if (rkSide !== s || s.linked || st === 'open') return;
      lobby(st === 'full' ? 'Room ' + code + ' already has a racquet.' : NO_SERVER, '', true, { err: true });
    });
    lobbyMode = 'racquet';
    lobby('Linking to room ' + code + '…', '', false, { busy: true });
    const t0 = performance.now();
    s.timer = setInterval(() => {
      if (rkSide !== s) return;
      const now = performance.now();
      if (!s.linked) {
        s.link.send({ t: 'hello' });
        if (now - t0 > 8000) lobby('No answer from room ' + code + '. Check the code on the game screen.', '', true, { err: true });
      } else {
        $('rkLost').hidden = now - s.lastHeard < RK_LOST;
        if (s.sensors && !s.sensors.heard && now - t0 > 3000 && !s.silent) { s.silent = true; $('rkSwing').textContent = "This phone isn't sending motion readings. It may have no gyroscope, or motion access is off for this site."; }
        if (s.silent && s.sensors && s.sensors.heard) { s.silent = false; $('rkSwing').textContent = s.sensors.aimed() ? 'Swing away.' : 'Point the top of this phone at the game screen and tap Aim.'; }
      }
    }, 500);
    s.link.send({ t: 'hello' });
  }
  function showRacquet() {
    const s = rkSide;
    lobbyMode = null;
    $('lobby').hidden = true;
    $('menu').hidden = true;
    $('practice').hidden = true;
    $('racquet').hidden = false;
    $('rkLost').hidden = true;
    $('rkAim').classList.add('primary');
    $('rkSwing').textContent = 'Point the top of this phone at the game screen and tap Aim.';
    s.sensors = CT.Racquet.listen((sw, shot, ago) => {
      if (rkSide !== s || !s.linked) return;
      const say = CT.Racquet.describe(sw, shot);
      s.link.send({ t: 'swing', input: shot, ago: Math.round(ago), say });
      $('rkSwing').textContent = 'Last swing: ' + say + (s.sensors.aimed() ? '' : '\nTap Aim to aim your shots.');
      buzz(30);
    });
    CT.Racquet.keepAwake(true);
    goFullscreen('portrait');
  }
  function leaveRacquet() {
    if (!rkSide) return;
    clearInterval(rkSide.timer);
    if (rkSide.sensors) rkSide.sensors.stop();
    rkSide.link.send({ t: 'bye' });
    rkSide.link.close();
    rkSide = null;
    $('racquet').hidden = true;
    CT.Racquet.keepAwake(false);
  }
  async function beRacquet() {
    // (an iPhone only lets the sensors be read after asking, from a tap)
    const ok = await CT.Racquet.askSensors();
    $('practice').hidden = true;
    lobbyMode = 'racquet';
    // (still let it try: some browsers say no here and send readings anyway)
    if (!ok) lobby("This phone didn't allow the game to read its motion sensors, so it may not work as the racquet. On an iPhone, allow Motion & Orientation Access when asked. You can still enter the code to try.", '', true, { err: true });
    else lobby('Enter the 4-letter code on the game screen.', '', true);
    $('codeInput').value = '';
    $('codeInput').focus();
  }

  function buzz(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* optional */ } }

  // ---------------- online ----------------
  // The host's phone runs the match. The guest sends taps and swipes, and
  // gets the match state back about 20 times a second plus every game event.
  function send(m) { if (net) net.link.send(m); }

  // The lobby sheet. opts: err (the text is an error), busy (waiting: a
  // spinner), retry (a function for a Try again button), friend (offer
  // Create room and Join room).
  let lobbyRetry = null;
  function lobby(text, code, joining, opts) {
    const o = opts || {};
    const el = $('lobbyText');
    el.textContent = text;
    el.classList.toggle('err', !!o.err);
    el.classList.toggle('busy', !!o.busy);
    $('lobbyTitle').textContent = lobbyMode === 'racquet' ? 'Phone racquet' : o.friend ? 'Play a friend' : 'Online';
    $('roomCode').textContent = code || '';
    $('roomCode').hidden = !code;
    $('codeInput').hidden = !joining;
    $('codeInput').classList.remove('bad');
    $('lobbyGo').hidden = !joining;
    $('friendBtns').hidden = !o.friend;
    lobbyRetry = o.retry || null;
    $('lobbyRetry').hidden = !lobbyRetry;
    $('lobby').hidden = false;
    $('menu').hidden = true;
    $('settings').hidden = true;
  }
  const NO_SERVER = "Couldn't reach the online server. Check your connection and try again.";

  function leaveOnline(tellOther) {
    stopQuick();
    if (!net) return;
    if (tellOther) send({ t: 'bye' });
    clearInterval(net.timer);
    net.link.close();
    if (net.held) { $('msg').hidden = true; msgTimer = 0; }
    net = null;
    me = 0;
    CT.showPing(renderer, null);
    showLinkNotes(null);
    CT.showOpponent(renderer, null);
    $('friendPill').hidden = true;
  }

  // (a message that makes no sense is dropped, not allowed to stop the match)
  function onNet(m) {
    if (!m || typeof m !== 'object') return;
    try { handleNet(m); } catch (e) { console.warn('bad message', m && m.t, e); }
  }
  function handleNet(m) {
    if (!net) return;
    net.lastHeard = performance.now();
    if (m.t === 'bye') { retireMatch('opp'); leaveOnline(false); showMenu('Your opponent left the match.'); return; }
    if (m.t === 'ping') { if (Number.isFinite(m.at)) send({ t: 'pong', at: m.at }); return; }
    if (m.t === 'pong') { if (net.lag && Number.isFinite(m.at)) net.lag.answered(m.at, performance.now()); return; }
    // (the other phone's hidden rating, up to date each match: see rating.js)
    if (net.quick && (m.t === 'hello' || m.t === 'start' || m.t === 'rematch')) net.oppRating = CT.Rating.clean(m.rating);
    if (net.role === 'host') {
      if (m.t === 'hello' && !net.started) {
        net.guestChar = CT.cleanChar(m.char);
        net.guestAuto = !!m.autoMove;
        meetOpponent(m.profile, net.guestChar);
        hostStart();
      } else if (m.t === 'in' && game && net.started) {
        // the guest's phone is someone else's: nothing it sends is trusted
        if (m.k === 'move') { const at = CT.Input.cleanSpot(m); if (at) CT.requestMove(game, 1, at.x, at.y); }
        else if (m.k === 'toss') CT.requestToss(game, 1);
        else if (m.k === 'swipe') {
          const input = CT.Input.cleanInput(m.input), err = CT.Input.cleanErr(m.err);
          if (input && err !== null) CT.requestSwipe(game, 1, input, err);
        }
      } else if (m.t === 'auto' && game && net.started) {
        net.guestAuto = !!m.on;
        CT.setAutoMove(game, 1, net.guestAuto);
      } else if (m.t === 'rematch' && game && game.phase === 'matchOver') wantRematch(1);
    } else {
      // (nor is the host's: CT.cleanStart, CT.cleanEvent and applySnapshot
      // take only what the engine itself could have sent)
      if (m.t === 'rematch' && game && game.phase === 'matchOver') wantRematch(0);
      else if (m.t === 'start') {
        const start = CT.cleanStart(m);
        net.started = true;
        net.lastSnap = performance.now();
        startPings();
        me = 1;
        meetOpponent(m.profile, start.p0);
        rateStart();
        $('lobby').hidden = true;
        net.again = [false, false];
        beginMatch({ ...start, control: ['remote', 'human'], remote: true, format: 'tb' });
      } else if (m.t === 'st' && game && game.remote) {
        net.lastSnap = performance.now();
        net.hostHeld = !!m.held;
        const was = game.phase + game.server;
        CT.applySnapshot(game, m.s);
        // events arrive just before the state they belong to, so the hint
        // is worked out again once that state is here
        if (game.phase + game.server !== was) hintForState();
      } else if (m.t === 'ev' && game && game.remote) {
        const d = CT.cleanEvent(m.type, m.d);
        if (!d) return;
        // this phone already played its own shot when the swipe was made
        if (m.type === 'hit' && d.side === me && game.predicted) return;
        if (m.type === 'whiff' && d.side === me) CT.cancelPrediction(game);
        onEvent(m.type, d);
      }
    }
  }

  // Names and pictures are only for friends, who swapped a room code. In a
  // quick match the other player is a stranger: neither phone sends its own,
  // or shows any that come (Rahul, 2026-12-22, for Google Play's rules on
  // what players can show each other).
  const myProfile = () => (net.quick ? undefined : CT.Net.cleanProfile(profile));
  // Quick matches are rated (rating.js), hidden from both players. A match
  // against an old build that sends no rating isn't.
  const myRating = () => (net.quick ? CT.Rating.mine() : undefined);
  // (once a match: a start message can come twice)
  function rateStart() {
    if (!net.quick || !net.oppRating || net.rated) return;
    net.rated = true;
    CT.Rating.begin(net.oppRating.r);
  }

  // The other player goes on the billboard in place of the tag and photo: a
  // friend's name (on the scoreboard too) and picture, or else the name of
  // the character they play.
  function meetOpponent(p, char) {
    net.friend = CT.Net.cleanProfile(net.quick ? null : p);
    net.oppChar = CT.CHARACTERS[char].name;
    showFriend(!net.hideFriend);
  }
  // (a friend's can be hidden from the pause menu, for the rest of the match
  // and its rematches)
  function showFriend(on) {
    net.hideFriend = !on;
    net.opp = on ? net.friend : CT.Net.cleanProfile(null);
    CT.showOpponent(renderer, { name: net.opp.name || net.oppChar, pic: net.opp.pic });
    $('friendPill').hidden = !(net.friend.name || net.friend.pic);
    $('friendPill').setAttribute('aria-pressed', String(on));
  }

  // Your profile in the menu: a name box and a picture you pick, cut to a
  // 96×96 square from its middle.
  function saveProfile() {
    try { localStorage.setItem('ct.profile', JSON.stringify(profile)); } catch (e) { /* storage is optional */ }
  }
  function showProfile() {
    $('nameInput').value = profile.name;
    $('picBtn').style.backgroundImage = profile.pic ? `url("${profile.pic}")` : '';
    $('picBtn').classList.toggle('set', !!profile.pic);
    $('picClear').hidden = !profile.pic;
  }
  function pickPicture(file) {
    if (!file || !/^image\//.test(file.type)) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const S = CT.Net.PIC_SIDE, c = document.createElement('canvas');
      c.width = c.height = S;
      const g = c.getContext('2d'), side = Math.min(img.naturalWidth, img.naturalHeight);
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
      URL.revokeObjectURL(url);
      // a JPEG, as good as fits the size limit (about 4-8 KB for a photo)
      let pic = '';
      for (const q of [0.88, 0.8, 0.7, 0.6, 0.5, 0.4]) { pic = c.toDataURL('image/jpeg', q); if (pic.length <= 12000) break; }
      const p = CT.Net.cleanProfile({ name: profile.name, pic });
      if (!p.pic) return;
      profile = p;
      saveProfile();
      showProfile();
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  }

  // Both phones ping each other every half second to measure the lag.
  function startPings() {
    clearInterval(net.timer);
    net.lag = CT.Net.createLagMeter();
    net.held = false;
    net.timer = setInterval(() => {
      const now = performance.now();
      net.lag.sent(now);
      send({ t: 'ping', at: now });
    }, CT.Net.PING_EVERY);
  }

  // Is the online match paused for lag? The host decides from its own ping
  // and sends that with each snapshot; the guest also stops if the host's
  // snapshots stop coming. The ping goes up on the billboard over 150 ms
  // (all the time with ?ping in the page URL), saying whether the phones
  // have a direct link or go through the relay.
  const alwaysPing = /[?&]ping\b/.test(location.search);

  // ?ping also puts two lines of notes at the bottom left: the trip to the
  // nearest Cloudflare data centre (and which one), the trip to the match's
  // room through it, and the direct link's last try (how many, how it ended,
  // and what kinds of address each phone offered: see candidateKind in
  // net.js). null takes it away.
  function showLinkNotes(d) {
    let el = $('linkNotes');
    if (!d) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'linkNotes';
      el.style.cssText = 'position:fixed;bottom:calc(30px + env(safe-area-inset-bottom));left:16px;right:8px;z-index:50;pointer-events:none;'
        + 'font:11px/1.35 monospace;color:#9ff;text-shadow:0 0 3px #000,0 0 3px #000;white-space:pre-wrap';
      document.body.appendChild(el);
    }
    const ms = (v) => (v === null ? '-' : Math.round(v) + ' ms');
    el.textContent = `edge ${d.colo || '?'} ${ms(d.edgeMs)} · room ${ms(d.relayMs)}\n`
      + `direct: ${d.state} (try ${d.offers}) · me ${d.mine} · them ${d.theirs}`;
  }
  function checkLag(now) {
    const st = net.lag.state(now);
    const held = game.phase !== 'matchOver' && (net.role === 'host' ? st.held : !!net.hostHeld || now - net.lastSnap > CT.Net.LAG.pause);
    // the number on the sign changes at most four times a second
    if (!net.shown || now - net.shown.at > 250 || held !== net.held) {
      net.shown = { at: now, ms: Math.round(st.ms / 10) * 10 };
      if (alwaysPing) showLinkNotes(net.link.diag());
    }
    CT.showPing(renderer, st.level || held || alwaysPing ? { ms: net.shown.ms, red: st.level === 'red' || held, slow: !!st.level, held, direct: net.link.direct() } : null);
    if (held !== net.held) {
      net.held = held;
      if (held) { showMsg('Paused', 'Slow connection', 'warn'); msgTimer = Infinity; }
      else showMsg('Play on', '', 'neutral');
    }
    return held;
  }

  // only matters before the match starts; mid-match the 6 s silence check handles it
  function onLink(n, status) {
    if (net !== n || net.started || status === 'open') return;
    clearInterval(net.timer);
    if (net.quick) { quickMatch(); return; }   // try someone else
    if (status === 'full') {
      // (a host whose new code is somehow taken just picks another)
      if (net.role === 'host') hostRoom();
      else lobby('Room ' + net.code + ' already has two players.', '', true, { err: true });
      return;
    }
    const code = net.code;
    lobby(NO_SERVER, '', false, { err: true, retry: net.role === 'guest' ? () => joinRoom(code) : () => hostRoom() });
  }

  // A quick match comes with a room code from the relay's queue (quickCode)
  // instead of making one up, and nobody needs to see it.
  function hostRoom(quickCode) {
    ensureAudio();
    leaveOnline(true);
    const code = quickCode || CT.Net.makeCode();
    net = { role: 'host', code, quick: !!quickCode, started: false, lastHeard: performance.now(), sendT: 0 };
    const n = net;
    net.link = CT.Net.connect(code, 'host', onNet, (st) => onLink(n, st));
    if (!quickCode) { lobby('Send this code to a friend. The match starts as soon as they join.', code, false); return; }
    lobby('Found a player. Starting…', '', false, { busy: true });
    // they never turned up: back in the queue
    net.timer = setTimeout(() => { if (net === n && !n.started) quickMatch(); }, QUICK_WAIT);
  }

  function joinRoom(code, quick) {
    ensureAudio();
    leaveOnline(true);
    net = { role: 'guest', code, quick: !!quick, started: false, lastHeard: performance.now() };
    const n = net;
    net.link = CT.Net.connect(code, 'guest', onNet, (st) => onLink(n, st));
    lobby(quick ? 'Found a player. Starting…' : 'Connecting to room ' + code + '…', '', false, { busy: true });
    // keep knocking until the host answers
    const t0 = performance.now();
    const hello = () => {
      send({ t: 'hello', char: humanChar, autoMove, profile: myProfile(), rating: myRating() });
      if (performance.now() - t0 < (quick ? QUICK_WAIT : 8000)) return;
      if (quick) quickMatch();
      else { clearInterval(net.timer); lobby('No answer from room ' + code + '. Check the code, and that your friend is still on the room screen.', '', true, { err: true }); $('codeInput').value = code; }
    };
    hello();
    net.timer = setInterval(hello, 500);
  }

  // Quick match: wait in the relay's queue for anyone else who is, then play
  // them in a room of the queue's choosing. Room codes still work as before.
  const QUICK_WAIT = 10000;   // ms for a matched phone to show up in the room
  let quick = null;           // the queue while this phone is waiting in it
  function quickMatch() {
    ensureAudio();
    leaveOnline(true);
    lobby('Looking for a player…', '', false, { busy: true });
    const q = (quick = CT.Net.seekMatch((m) => {
      if (quick !== q) return;
      quick = null;
      if (m.role === 'host') hostRoom(m.code); else joinRoom(m.code, true);
    }, (st) => {
      if (quick !== q) return;
      lobby(st === 'error' ? "Couldn't reach the online server. Still trying…" : 'Looking for a player…', '', false, { busy: true, err: st === 'error' });
    }));
  }

  // Players online, and online matches in play (as on Lichess), under
  // Quick match on the menu: counted while the game
  // is open and on screen (CT.Net.presence), asked again every little while
  // the menu shows. Until a number comes (offline, ?local) the tile says
  // what it always did.
  const ONLINE_ASK = 15000;
  let presence = null;
  function showOnline(c) {
    $('quickWho').textContent = !c ? "Anyone who's looking"
      : c.n <= 1 ? 'Just you online now'
      : c.n + ' online' + (c.games ? ' · ' + c.games + ' in play'
        // (two looking are paired at once, so this is only ever one)
        : c.looking ? ' · 1 waiting' : '');
  }
  function watchOnline(on) {
    if (on && !presence) presence = CT.Net.presence(showOnline);
    else if (!on && presence) { presence.close(); presence = null; showOnline(null); }
  }
  function askOnline() {
    if (presence && !document.hidden && !$('menu').hidden) presence.ask();
  }

  function stopQuick() {
    if (!quick) return;
    const q = quick;
    quick = null;
    q.close();
  }

  function hostStart() {
    net.started = true;
    startPings();
    me = 0;
    // online matches always use Pro ball speed, with a serve clock
    // the host serves first in the first match, then they take turns
    net.matches = (net.matches || 0) + 1;
    net.again = [false, false];
    // (and are a single tiebreak)
    const cfg = { p0: humanChar, p1: net.guestChar, timeScale: 1, control: ['human', 'remote'], autoMove: [autoMove, net.guestAuto], serveClock: SERVE_CLOCK,
      firstServer: (net.matches - 1) % 2, format: 'tb' };
    send({ t: 'start', p0: cfg.p0, p1: cfg.p1, timeScale: cfg.timeScale, serveClock: cfg.serveClock, firstServer: cfg.firstServer, profile: myProfile(), rating: myRating() });
    rateStart();
    $('lobby').hidden = true;
    beginMatch(cfg);
  }

  // ---------------- flow ----------------
  function layout() {
    const W = window.innerWidth, H = window.innerHeight;
    const hud = $('hud').getBoundingClientRect();
    // leave a band of open sky between the scoreboard and the roof edge
    CT.resizeRenderer(renderer, W, H, hud.bottom + Math.min(80, H * 0.08), 56, hud.bottom);
  }

  // Fill the screen when a match starts (browsers only allow this from a
  // tap), held upright.
  function goFullscreen(orient) {
    const lock = () => { try { screen.orientation.lock(orient || 'portrait').catch(() => {}); } catch (e) { /* optional */ } };
    const el = document.documentElement;
    if (installed) { lock(); return; }
    if (!fullOn) return;
    if (document.fullscreenElement || document.webkitFullscreenElement) { lock(); return; }
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) return;
    try {
      const p = req.call(el, { navigationUI: 'hide' });
      if (p && p.then) p.then(lock).catch(() => {});
    } catch (e) { /* not allowed here */ }
  }

  function leaveFullscreen() {
    // installed, the app's own way up (portrait) comes back
    if (installed) { try { screen.orientation.unlock(); } catch (e) { /* optional */ } return; }
    try {
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitFullscreenElement && document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch (e) { /* nothing to leave */ }
  }

  // A CPU-vs-CPU rally plays behind the menu.
  // note: a line to show on the menu, saying why you're back on it
  function showMenu(note) {
    // (only ever a line of text: a tap event handed in by mistake shows nothing)
    if (typeof note !== 'string') note = '';
    stopRec();
    setDemo(false);
    $('menuNote').textContent = note;
    $('menuNote').hidden = !note;
    requestAnimationFrame(drawPortraits);
    // behind the menu it just rains (with the storm off, Rain 3D is dry: no rain at all)
    CT.stormEvent(renderer, 'reset', stormOn ? 1 : 0);
    updateRain();
    $('tutBtn').hidden = seen;
    // nothing from the match is left showing through the menu
    $('msg').hidden = true; msgTimer = 0;
    $('shot').hidden = true; shotTimer = 0;
    setHint(''); setGhost(null);
    showFull(fullOn);
    if (net) retireMatch('me');
    leaveOnline(true);
    tut = null;
    canSave = false;
    showSaved();
    tracker = null; oppTracker = null;
    achQueue = [];
    $('lobby').hidden = true;
    CT.Music.setPlaying(false);
    $('end').hidden = true;
    document.body.classList.remove('ended');
    $('pauseMenu').hidden = true;
    paused = false;
    $('menu').hidden = false;
    askOnline();
    game = CT.createGame({ p0: 'octopus', p1: 'philosopher', timeScale: 0.6, control: ['cpu', 'cpu'], onEvent: () => {} });
    applyShown();
    reloadIfNewBuild();
  }

  // New builds. An installed app is rarely started afresh: the phone brings
  // the open page back from the background. So whenever it comes back (and
  // every few minutes it sits open) the page asks the server which build is
  // live (/version, the Worker's deployment id). The page itself opens
  // from the service worker's saved copy, so when the live build isn't
  // the one this page came from (or it changes while open), the
  // service worker downloads all of it first (sw.js update), with a small
  // pill on the menu counting up, and only then does the page reload, so
  // the new build opens at once, 3D included, and works offline. The reload
  // only happens on the main menu with nothing else open, never in a match,
  // or a room; a match in progress gets the new build when it ends.
  // Nothing is ever blocked: the pill takes no touches, and offline, or
  // where there is no /version (a local server), nothing happens.
  let build = null, live = null, newBuild = false, fetched = false, stall = 0;
  async function keptBuild() {
    if (!(navigator.serviceWorker && navigator.serviceWorker.controller)) return null;
    try {
      const res = await fetch('sw-build', { cache: 'no-store' });
      return res.ok ? (await res.json()).v || null : null;
    } catch (e) { return null; }
  }
  async function checkBuild() {
    if (newBuild || !/^https?:$/.test(location.protocol)) return;
    try {
      const res = await fetch('version', { cache: 'no-store' });
      if (!res.ok) return;
      const v = (await res.json()).v;
      if (!v) return;
      // (the page opens from the service worker's saved copy, which may
      // be an older build than the live one: the worker says which it is)
      if (build === null) build = (await keptBuild()) || v;
      if (v !== build) { live = v; newBuild = true; fetchBuild(); }
    } catch (e) { /* offline: try again next time */ }
  }
  function fetchBuild() {
    const sw = navigator.serviceWorker && navigator.serviceWorker.controller;
    // (no service worker in charge, so nothing kept offline: just reload)
    if (!sw) { fetched = true; reloadIfNewBuild(); return; }
    updatePill('Updating', 0);
    sw.postMessage({ t: 'update', v: live });
    watchStall();
  }
  // (nothing heard for a while, say the worker was replaced mid-way: give
  // up quietly and try again at the next check)
  function watchStall() {
    clearTimeout(stall);
    stall = setTimeout(() => { if (newBuild && !fetched) buildFailed(); }, 30000);
  }
  function buildFailed() {
    clearTimeout(stall);
    newBuild = false;
    $('update').hidden = true;
  }
  function onUpdateNote(m) {
    if (!m || m.t !== 'update' || !newBuild || fetched) return;
    if (m.failed) { buildFailed(); return; }
    watchStall();
    if (!m.done) { updatePill('Updating', m.p); return; }
    clearTimeout(stall);
    fetched = true;
    updatePill('Update ready', 1, true);
    // (a moment at 100% before the screen goes)
    setTimeout(reloadIfNewBuild, 700);
  }
  function updatePill(what, p, done) {
    const el = $('update');
    el.querySelector('.what').textContent = what;
    el.querySelector('.pct').textContent = p == null ? '' : Math.floor(p * 100) + '%';
    el.querySelector('.fill').style.width = (p == null ? 0 : p * 100) + '%';
    el.classList.toggle('done', !!done);
    el.hidden = false;
  }
  function reloadIfNewBuild() {
    if (!newBuild || !fetched || document.hidden) return;
    const quiet = ['lobby', 'trophies', 'help', 'news', 'credits', 'settings', 'end', 'pauseMenu'].every((id) => $(id).hidden);
    // (not while a name or room code is being typed)
    const el = document.activeElement, typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
    if ($('menu').hidden || !quiet || typing) return;
    try { sessionStorage.setItem('ct.updated', '1'); } catch (e) { /* only for the note after */ }
    updatePill('Restarting', null, true);
    location.reload();
  }
  // just reloaded into a new build: say so for a moment
  function sayUpdated() {
    let was = null;
    try { was = sessionStorage.getItem('ct.updated'); sessionStorage.removeItem('ct.updated'); } catch (e) { /* no note */ }
    if (!was) return;
    updatePill('Updated', 1, true);
    $('update').querySelector('.pct').textContent = '✓';
    setTimeout(() => { if (!newBuild) $('update').hidden = true; }, 2500);
  }

  // An online rematch starts once both players have asked for it. `side`
  // is who just asked (0 = the host).
  function wantRematch(side) {
    if (!net || !net.again || !game || game.phase !== 'matchOver') return;
    net.again[side] = true;
    if (side === me) { send({ t: 'rematch', rating: myRating() }); $('rematch').textContent = 'Waiting for opponent…'; }
    else if (!net.again[me]) {
      const el = $('endNote'), was = el.hidden ? '' : el.textContent;
      el.textContent = (was ? was + ' · ' : '') + 'Opponent wants a rematch';
      el.hidden = false;
    }
    if (net.role === 'host' && net.again[0] && net.again[1]) hostStart();
  }

  // Play vs CPU, or Rematch (online, both players have to ask).
  function startMatch(lv) {
    if (net) { wantRematch(me); return; }
    // (a click hands in an event: only a level name counts)
    if (typeof lv !== 'string') lv = level;
    me = 0;
    tut = null;
    setDemo(false);
    retireSaved();
    clearSaved();
    warmVoice();
    if (!$('newsNote').hidden) markNewsSeen();
    savedLevel = lv;
    canSave = true;
    const cpuChar = humanChar === 'octopus' ? 'philosopher' : 'octopus';
    // you serve first in your first match, then you and the CPU take turns
    let first = 0;
    try { first = localStorage.getItem('ct.first') === '0' ? 1 : 0; localStorage.setItem('ct.first', String(first)); } catch (e) { /* storage is optional */ }
    beginMatch({ p0: humanChar, p1: cpuChar, control: ['human', 'cpu'], autoMove: [autoMove, false], firstServer: first, format, ...CT.levelOpts(lv) });
  }

  function beginMatch(cfg) {
    // a room code box left focused would keep the on-screen keyboard live
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    // a new match starts under clear stars, dry until the first winner (a
    // lesson or practice: raining from the start; the storm off: no rain at all)
    CT.stormEvent(renderer, 'reset', stormOn && cfg.drill ? 1 : 0);
    updateRain();
    lastHit = null;
    if (theme === 'rain') loadThunder();
    goFullscreen('portrait');
    showFull(isFullscreen());   // turns on when the browser says it went full screen
    CT.Music.setPlaying(true);
    touch = null;
    // events fired while the game is being built are ignored; the HUD is
    // refreshed below once it exists. The host also forwards every event.
    let g = null;
    tracker = tut || cfg.drill || cfg.demo ? null : CT.createAchievementTracker(me, net ? 'online' : cfg.mode || level, cfg.trackerState, cfg['p' + me]);
    oppTracker = tracker && CT.createAchievementTracker(1 - me, tracker.mode, cfg.oppTrackerState, cfg['p' + (1 - me)]);
    achQueue = []; achNew = [];
    g = CT.createGame({ ...cfg, firstServer: cfg.firstServer === 1 ? 1 : 0, onEvent: (t, d) => {
      if (!g || game !== g) return;
      onEvent(t, d);
      if (net && net.role === 'host') send({ t: 'ev', type: t, d });
    } });
    game = g;
    $('menu').hidden = true;
    $('end').hidden = true;
    $('endTut').hidden = true;
    document.body.classList.remove('ended');
    $('pauseMenu').hidden = true;
    paused = false;
    applyShown();
    updateHud();
    hintForState();
    if (cfg.resume) {
      const m = g.match;
      showMsg('Match resumed', CT.matchScoreText(m, me) + (m.tiebreak ? ' · Tiebreak' : ''), 'neutral');
    } else if (!cfg.drill && !cfg.demo) {
      const f = CT.matchFormat(g.match);
      if (f === 'tb') showMsg('Tiebreak', 'First to 7, win by 2', 'neutral');
      else showMsg(f === 'bo3' ? 'Best of 3 sets' : 'First to 6', 'Tiebreak at 6–6', 'neutral');
    }
  }

  function frame(now) {
    animatePortraits(now);
    // 60 frames a second at most: a 90 or 120 Hz phone would otherwise draw
    // the whole scene up to twice as often for little gain
    if (now < frameDue - 2) { requestAnimationFrame(frame); return; }
    // After a late frame the next one still waits most of a frame: on a 120 Hz
    // screen, catching up at once would show frames 25 ms then 8 ms apart.
    frameDue = now - frameDue > 50 ? now + FRAME_MS : Math.max(frameDue + FRAME_MS, now + FRAME_MS - 4);
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    // an online match can't be paused: the pause menu just sits over it.
    // It does stop while the link is too slow to play on.
    // (while the rooftop loads behind its loading sky the match waits,
    // as it does when paused; online it can't wait)
    const loading = CT.loading3d(renderer);
    if (loading) touch = null;
    if (loading !== wasLoading) { wasLoading = loading; document.body.classList.toggle('loading3d', !!loading); }
    if (game && (!paused || net) && !(loading && !net)) {
      const held = !!(net && net.started && net.lag) && checkLag(now);
      if (!held && !demoHold()) CT.updateGame(game, dt);
      if (net && net.started) {
        if (net.role === 'host' && now - net.sendT > 50) { net.sendT = now; send({ t: 'st', s: CT.snapshot(game), held }); }
        if (now - net.lastHeard > 6000) { retireMatch('lost'); leaveOnline(false); showMenu('Connection to the other player was lost.'); }
      }
      updateHud();
      placeGhost();
      if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0) $('msg').hidden = true; }
      if (shotTimer > 0) { shotTimer -= dt; if (shotTimer <= 0) $('shot').hidden = true; }
      showAchievements(now / 1000);
    }
    syncBack();
    if (game) {
      // draw the ball where it's shown (online it can lag the real one briefly)
      const info = paused ? null : CT.incomingInfo(game, me), ball = game.ball;
      const land = paused || hidden('hints') ? null : CT.landingFor(game, me, info);
      game.ball = CT.viewBall(game);
      try { CT.renderGame(renderer, game, me, info, land); } finally { game.ball = ball; }
      recFrame();
      placeListener();
    }
    requestAnimationFrame(frame);
  }

  // The phone's back button. On the main menu it leaves the game as usual.
  // Anywhere else (a screen over the menu, the online lobby, a match) the
  // page keeps one extra history entry, so back stays in the game and
  // steps back once: it closes the screen, cancels the lobby, or pauses a
  // match (and resumes it from the pause menu). The entry is checked every
  // frame and taken away again once you're back on the menu.
  // (back from the privacy policy, the page may start again on that entry)
  let backEntry = !!(history.state && history.state.ct === 'back'), dropping = false;
  function backCloses() {
    return $('menu').hidden || ['news', 'credits', 'settings', 'trophies', 'help', 'practice'].some((id) => !$(id).hidden);
  }
  function syncBack() {
    if (dropping) return;
    const want = backCloses();
    if (want && !backEntry) { backEntry = true; try { history.pushState({ ct: 'back' }, ''); } catch (e) { /* not allowed here */ } }
    else if (!want && backEntry) { backEntry = false; dropping = true; history.back(); }
  }
  function onBack() {
    if (dropping) { dropping = false; return; }   // our own step back
    backEntry = false;
    const open = (id) => !$(id).hidden;
    if (open('news')) $('newsClose').click();
    else if (open('credits')) $('creditsClose').click();
    else if (open('settings')) $('settingsClose').click();
    else if (open('trophies')) $('achClose').click();
    else if (open('help')) $('helpClose').click();
    else if (open('practice')) $('practiceClose').click();
    else if (open('lobby')) $('lobbyCancel').click();
    else if (open('end')) showMenu();
    else if (game && $('menu').hidden) setPaused(!paused);
    syncBack();
  }

  function pickChar(id) {
    if (!CT.CHARACTERS[id]) return;
    humanChar = id;
    try { localStorage.setItem('ct.char', id); } catch (e) { /* storage is optional */ }
    document.querySelectorAll('.pick').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.char === id)));
  }

  function setAutoMove(on) {
    autoMove = on;
    try { localStorage.setItem('ct.autoMove', on ? '1' : '0'); } catch (e) { /* storage is optional */ }
    document.querySelectorAll('[data-auto]').forEach((b) => b.setAttribute('aria-pressed', String(on)));
    if (game && game.control[me] === 'human') CT.setAutoMove(game, me, on);
    if (isGuest()) send({ t: 'auto', on });
    hintForState();
  }

  function setMusic(v, boot) {
    music = v;
    try { localStorage.setItem('ct.music', v); } catch (e) { /* storage is optional */ }
    document.querySelectorAll('[data-music]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.music === v)));
    if (!boot) ensureAudio();
    if (v !== 'off') CT.Music.setTrack(v === 'zen' ? 'zen' : 'match');
    CT.Music.setOn(v !== 'off');
    showStyle();
  }

  function setShown(k, on) {
    shown[k] = on;
    try { localStorage.setItem('ct.' + k, on ? '1' : '0'); } catch (e) { /* storage is optional */ }
    document.querySelectorAll('[data-show="' + k + '"]').forEach((b) => b.setAttribute('aria-pressed', String(on)));
    applyShown();
    showStyle();
  }

  // the Style row: Cyberpunk or Zen when every setting it covers matches, else Custom
  function styleNow() {
    for (const k in STYLES) {
      const st = STYLES[k];
      if (st.music === music && Object.keys(shown).every((s) => st[s] === shown[s])) return k;
    }
    return 'custom';
  }
  function showStyle() {
    const v = styleNow();
    document.querySelectorAll('[data-style]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.style === v)));
  }
  function setStyle(k) {
    const st = STYLES[k];
    if (!st) return;
    for (const s in shown) setShown(s, st[s]);
    setMusic(st.music);
  }

  function inMatch() { return !!game && $('menu').hidden; }
  function isFullscreen() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }

  // In a match the buttons show whether the page really is full screen (the
  // browser can leave it on its own, e.g. when switching apps); in the menu
  // they show the setting.
  function showFull(on) {
    document.querySelectorAll('[data-full]').forEach((b) => b.setAttribute('aria-pressed', String(on)));
  }

  // The game as an app: a service worker keeps it playable offline (sw.js),
  // and the menu offers Install app. Android's browser hands over its own
  // install prompt; iPhones and iPads install from Share, so the button
  // says how. Once installed, the button goes.
  function setupInstall() {
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => { /* plays fine without it */ });
      navigator.serviceWorker.addEventListener('message', (e) => onUpdateNote(e.data));
    }
    const btn = $('installBtn'), hint = $('installHint');
    if (!btn || installed) return;
    let prompt = null;
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    btn.hidden = !apple;
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; btn.hidden = false; });
    window.addEventListener('appinstalled', () => { prompt = null; btn.hidden = hint.hidden = true; });
    btn.addEventListener('click', () => {
      if (prompt) {
        // a prompt works once; the browser offers a fresh one later if declined
        prompt.prompt().catch(() => {});
        prompt = null;
        btn.hidden = true;
      } else {
        hint.hidden = !hint.hidden;
      }
    });
  }

  function setFull(on) {
    fullOn = on;
    try { localStorage.setItem('ct.full', on ? '1' : '0'); } catch (e) { /* storage is optional */ }
    showFull(on);
    // from the pause menu, the tap itself can go full screen
    if (!on) leaveFullscreen(); else if (inMatch()) goFullscreen('portrait');
  }

  function setView(v) {
    view = v;
    try { localStorage.setItem('ct.view', v); } catch (e) { /* storage is optional */ }
    CT.setView(renderer, v === 'chase' ? 'chase' : 'first');
    document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
    const cb = $('camBtn');
    cb.textContent = v === 'first' ? '3P' : '1P';
    cb.setAttribute('aria-label', v === 'first' ? 'Switch to chase view' : 'Switch to first-person view');
  }

  // Settings' Sound row: which of Real, Cyberpunk and Off is picked
  function showSound() {
    const v = muted ? 'off' : realSounds ? 'real' : 'cyber';
    document.querySelectorAll('[data-sound]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sound === v)));
  }
  function setSfx(on) {
    muted = !on;
    try { localStorage.setItem('ct.sfx', on ? '1' : '0'); } catch (e) { /* storage is optional */ }
    document.querySelectorAll('[data-sfx]').forEach((b) => b.setAttribute('aria-pressed', String(on)));
    showSound();
    updateRain();
  }

  // A table of you against them: rows of [label, yours, theirs]; a row
  // without theirs (a shared or a you-only number) spans both columns.
  function vsTable(tb, them, rows) {
    tb.textContent = '';
    const tr = (cells, head) => {
      const row = document.createElement('tr');
      cells.forEach((c, i) => {
        const cell = document.createElement(head || !i ? 'th' : 'td');
        cell.textContent = c;
        if (cells.length === 2 && i === 1) cell.colSpan = 2;
        row.append(cell);
      });
      tb.append(row);
    };
    tr(['', 'You', them], true);
    for (const r of rows) tr(r[2] === undefined ? r.slice(0, 2) : r);
  }
  // metres run in rallies, always in metres (Rahul: no km)
  const metres = (v) => (!v ? '–' : Math.round(v) + ' m');
  // one match's rows (t: your totals, u: theirs, if known)
  function matchStatRows(t, u) {
    const them = (k, f) => (u ? (f ? f(u[k]) : u[k] || 0) : '–');
    const kmh = (v) => (v ? v + ' km/h' : '–');
    return [['Points won', t.points || 0, them('points')], ['Winners', t.winners || 0, them('winners')], ['Unforced errors', t.unforcedErrors || 0, them('unforcedErrors')],
      ['Aces', t.aces || 0, them('aces')], ['Double faults', t.doubleFaults || 0, them('doubleFaults')],
      ['Fastest serve', kmh(t.fastestServe), them('fastestServe', kmh)], ['Distance run', metres(t.distance), them('distance', metres)],
      ['Longest rally', t.longestRally ? t.longestRally + ' shots' : '–']];
  }
  let quitArmed = 0;   // when Quit was first tapped in an online match
  let wasLoading = false;   // the 3D rooftop was loading last frame (hides the hints)
  let restartArmed = 0;   // when Restart was first tapped
  let pauseTab = 'stats';   // the pause menu's open tab (kept between pauses)
  function showPauseTab(k) {
    // (both stay laid out, so the box is as tall as the taller page)
    $('pauseStats').classList.toggle('off', k !== 'stats');
    $('pauseSet').classList.toggle('off', k !== 'settings');
    document.querySelectorAll('[data-ptab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.ptab === k)));
  }
  function setPaused(v) {
    if (!game || game.phase === 'matchOver') return;
    paused = v;
    if (v) {
      // the score, and what Quit will do
      const m = game.match, o = 1 - me, name = (side) => (side === me ? 'You' : callName(side));
      const pts = m.tiebreak || m.points[0] + m.points[1] ? ' · ' + CT.pointLabel(m, me) + '–' + CT.pointLabel(m, o) : '';
      const sc = CT.matchFormat(m) === 'tb' ? ' v ' : ' ' + CT.matchScoreText(m, me) + ' ', tbPts = CT.matchFormat(m) === 'tb' ? ' · Tiebreak' : '';
      $('pauseScore').textContent = tut && tut.practice ? `Practice: ${tut.practice.title} · ${tut.made} of ${tut.tried} made` : tut ? `Lesson ${tut.i + 1} of ${LESSONS.length}: ${LESSONS[tut.i].title}` : `${name(me)}${sc}${name(o)}${tbPts}${pts}`;
      // this match's numbers so far, you against them, a row per stat
      const t = !tut && tracker && tracker.state().totals, u = t && oppTracker && oppTracker.state().totals;
      // Stats or Settings, under their tabs (no stats in the tutorial: Settings only)
      $('pauseTabs').hidden = !t;
      showPauseTab(t ? pauseTab : 'settings');
      if (t) {
        const rows = matchStatRows(t, u);
        vsTable($('pauseStats'), name(o).replace('Your opponent', 'Opponent'), rows);
      }
      $('pauseTitle').textContent = net ? 'Menu' : 'Paused';
      $('pauseNote').hidden = !net;
      quitArmed = 0;
      restartArmed = 0;
      // a CPU match can start again; online and the tutorial can't
      $('restart').hidden = !!(tut || net || !canSave);
      $('restart').firstChild.textContent = 'Restart match';
      $('restartNote').textContent = 'Start this match again from 0–0';
      $('pickShot').hidden = !tut;
      $('pickShot').textContent = tut && tut.practice ? 'Pick another shot' : 'Practice a shot instead';
      $('quit').firstChild.textContent = tut && tut.practice ? 'Quit practice' : tut ? 'Quit tutorial' : net ? 'Leave match' : 'Quit to menu';
      $('quitNote').textContent = tut ? '' : net ? 'This ends the match for both of you' : canSave ? 'This match is saved' : '';
    }
    // two buttons share a row: one left on its own takes the whole row
    const pair = [...document.querySelectorAll('#pauseMenu .btns .btn:not(.primary)')].filter((b) => !b.hidden);
    pair.forEach((b, i) => b.classList.toggle('wide', i === pair.length - 1 && pair.length % 2 === 1));
    $('pauseMenu').hidden = !v;
    holdRec(v);
    updateRecUi();
  }

  function setGfx(value) {
    gfx = value;
    try { localStorage.setItem('ct.gfx', value); } catch (e) { /* storage is optional */ }
    document.querySelectorAll('[data-gfx]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.gfx === value)));
    const was = renderer.quality, wasMax = renderer.max;
    CT.setQuality(renderer, GFX[value]);
    if ((renderer.quality !== was || renderer.max !== wasMax) && renderer.args) CT.resizeRenderer(renderer, ...renderer.args);
    showShadows();
  }

  function setTheme(value) {
    theme = value;
    try { localStorage.setItem('ct.theme', value); } catch (e) { /* storage is optional */ }
    document.querySelectorAll('[data-theme]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === value)));
    $('courtPill').textContent = 'Court: ' + THEME_NAME[value];
    CT.setTheme(renderer, value);
    updateRain();
    // settings that only a 3D theme uses are greyed out under the others
    document.querySelectorAll('[data-storm]').forEach((b) => { b.disabled = value !== 'rain'; });
    document.querySelectorAll('[data-models]').forEach((b) => { b.disabled = value === 'cyberpunk'; });
    showShadows();
  }

  function showShadows() {
    const none = theme === 'cyberpunk' || !models3d, auto = gfx === 'auto';   // (only the 3D players throw them)
    if (!auto) renderer.lampShadows = shadowsOn;
    document.querySelectorAll('[data-shadows]').forEach((b) => {
      b.disabled = none || auto;
      b.classList.toggle('by-auto', auto && !none);
      b.setAttribute('aria-pressed', String(auto ? !!renderer.lampShadows : shadowsOn));
    });
  }

  function setShadows(on) {
    shadowsOn = on;
    try { localStorage.setItem('ct.shadows', on ? '1' : '0'); } catch (e) { /* storage is optional */ }
    showShadows();
  }

  function setStorm(on) {
    stormOn = on;
    try { localStorage.setItem('ct.storm', on ? '1' : '0'); } catch (e) { /* storage is optional */ }
    document.querySelectorAll('[data-storm]').forEach((b) => b.setAttribute('aria-pressed', String(on)));
    // switched off mid-match: the sky clears and it rains
    // (off: no rain at all; on behind the menu: rain)
    if (!on || !$('menu').hidden) { CT.stormEvent(renderer, 'reset', on ? 1 : 0); updateRain(); }
  }

  function setBall(value) {
    ballLook = value;
    try { localStorage.setItem('ct.ball', value); } catch (e) { /* storage is optional */ }
    document.querySelectorAll('[data-ball]').forEach((b) => b.setAttribute('aria-pressed', String(value === 'real')));
    document.querySelectorAll('[data-ball-look]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ballLook === value)));
    CT.setBall(renderer, value);
  }

  function setModels(on) {
    models3d = on;
    try { localStorage.setItem('ct.chars3d', on ? '1' : '0'); } catch (e) { /* storage is optional */ }
    document.querySelectorAll('[data-models]').forEach((b) => b.setAttribute('aria-pressed', String(on)));
    renderer.chars3d = on;
    showShadows();
    if (theme) CT.setTheme(renderer, theme);   // (Auto graphics keeps a level for each: see render.js autoSlot)
  }

  // preview portraits on the menu cards
  // (painted in ordinary memory, not on the graphics chip: a phone can wipe
  // a chip-held canvas while another app has the screen, and a lost one
  // draws nothing, so they went blank. Painted again on coming back, when
  // the menu shows, and if the browser restores one)
  // On the menu the picked character shows its shots: a forehand, a
  // backhand and a serve, one swing every SHOW_EVERY seconds. The other one
  // just stands there.
  const SHOWCASE = ['fh', 'bh', 'serve'], SHOW_EVERY = 1.5, SHOW_SWING = 0.55;
  const stillMenu = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function portraitPose(id, t) {
    if (stillMenu || id !== humanChar) return { t, facing: 'front', swing: -1, wing: 'fh', running: false };
    const k = t / SHOW_EVERY, n = Math.floor(k), f = (k - n) * SHOW_EVERY;
    const wing = SHOWCASE[((n % 3) + 3) % 3];
    return { t, facing: 'front', swing: f < SHOW_SWING ? f / SHOW_SWING : -1, wing, running: false };
  }
  function drawPortraits() {
    const t = performance.now() / 1000;
    document.querySelectorAll('canvas.portrait').forEach((cv) => {
      // (not while the menu is hidden: it has no size then)
      if (!cv.clientWidth) return;
      if (!cv.dataset.watched) { cv.dataset.watched = '1'; cv.addEventListener('contextrestored', drawPortraits); }
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      // (room above the head for the serve's racket)
      const s = h / 2.9;
      ctx.translate(w / 2, h - 6);
      ctx.scale(s, s);
      CT.drawCharacter(ctx, cv.dataset.char, portraitPose(cv.dataset.char, t), 1);
    });
  }
  // the cards' swings run while the menu shows, about 30 times a second
  let portraitAt = 0;
  function animatePortraits(now) {
    if (stillMenu || $('menu').hidden || now - portraitAt < 32) return;
    portraitAt = now;
    drawPortraits();
  }

  // ---------------- achievements screen ----------------
  // Unlocked achievements come first; locked ones follow, greyed out, with
  // how to earn them.
  // [label, yours, theirs (none: spans both columns)]
  const STAT_ROWS = [['Matches', (s) => s.played], ['Won', (s) => s.won + (s.played ? ' (' + Math.round(100 * s.won / s.played) + '%)' : '')],
    ['Win streak', (s) => s.streak], ['Best streak', (s) => s.bestStreak], ['Games won', (s) => s.games, (o) => o.games], ['Points won', (s) => s.points, (o) => o.points],
    ['Aces', (s) => s.aces, (o) => o.aces], ['Double faults', (s) => s.doubleFaults, (o) => o.doubleFaults], ['Winners', (s) => s.winners, (o) => o.winners],
    ['Unforced errors', (s) => s.unforcedErrors, (o) => o.unforcedErrors], ['Longest rally', (s) => s.longestRally ? s.longestRally + ' shots' : '–'],
    ['Fastest serve', (s) => s.fastestServe ? s.fastestServe + ' km/h' : '–', (o) => o.fastestServe ? o.fastestServe + ' km/h' : '–'],
    ['Distance run', (s) => metres(s.distance), (o) => metres(o.distance)]];
  let statMode = 'all';
  const GOLDEN = 1000;
  // The menu has separate Achievements and Stats buttons; both open this
  // sheet, showing one part or the other.
  function showTrophies(part) {
    $('achPart').hidden = part !== 'ach';
    $('statsPart').hidden = part !== 'stats';
    $('trophyTitle').textContent = part === 'ach' ? 'Trophies' : 'Stats';
    const got = CT.ACHIEVEMENTS.filter((a) => ach.earned[a.id]);
    const locked = CT.ACHIEVEMENTS.filter((a) => !ach.earned[a.id]);
    const list = $('achList');
    list.textContent = '';
    for (const a of [...got, ...locked]) {
      const e = ach.earned[a.id];
      const li = document.createElement('li');
      // earned 1000 times, it turns gold and stops counting
      const golden = e && e.n >= GOLDEN;
      if (!e) li.className = 'locked';
      else if (golden) li.className = 'golden';
      const nm = document.createElement('b'); nm.textContent = a.name;
      // (a match format's own version says which format)
      const tag = [a.pro ? 'Pro' : '', a.char ? CT.CHARACTERS[a.char].name : '', a.fmt ? (a.any ? ANY_NAMES : FORMAT_NAMES)[a.fmt] : ''].filter(Boolean).join(' · ');
      if (tag) { const t = document.createElement('i'); t.textContent = tag; nm.append(' ', t); }
      const ds = document.createElement('span'); ds.textContent = a.desc;
      const n = document.createElement('em'); n.textContent = e ? '×' + e.n : 'Locked';
      if (golden) li.append(nm, ds); else li.append(nm, n, ds);
      list.append(li);
    }
    $('achEmpty').hidden = got.length > 0;
    histMode = null;
    showStats(statMode);
    $('trophies').hidden = false;
  }
  function showStats(mode) {
    statMode = mode;
    document.querySelectorAll('[data-stats]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.stats === mode)));
    const s = CT.achievementStats(ach, mode), o = CT.oppStats(ach, mode);
    vsTable($('statList'), 'Opponents', STAT_ROWS.map(([label, f, g]) => [label, f(s), g ? g(o) : undefined]));
    showHistory(mode);
  }
  // Finished matches, newest first, for the same tab as the stats.
  // HIST_PAGE matches a page; switching tab goes back to the first page.
  const RETIRED = { me: 'You left', opp: 'Opponent left', lost: 'Connection lost', replaced: 'New match started' };
  const LESSON_TIME = 0.82;
  const FORMAT_NAMES = { tb: 'Tiebreak', set: 'One set', bo3: 'Best of 3' };
  // (a version that counts in any tiebreak, or any set)
  const ANY_NAMES = { tb: 'Any tiebreak', set: 'Any set' };
  // what Play starts, under its label
  const playWhat = () => FORMAT_NAMES[format] + ' · ' + MODE_NAMES[level];
  const MODE_NAMES = { chill: 'Chill', club: 'Club', pro: 'Pro', online: 'Online' };
  // A history row's score, ours first: a tiebreak match's points, or each
  // set's games with any tiebreak (older entries: the one set)
  function historyScore(h) {
    const ok = (x) => Array.isArray(x) && x.length >= 2;
    if (h.format === 'tb') {
      const s = ok(h.sets) && h.sets[0];
      return s && s.length > 2 ? s[2] + '–' + s[3] : h.score ? h.score.join('–') : h.tiebreak ? h.tiebreak.join('–') : '0–0';
    }
    if (ok(h.sets) && h.sets.every(ok)) return h.sets.map((x) => x[0] + '–' + x[1] + (x.length > 2 ? ' (' + x[2] + '–' + x[3] + ')' : '')).join(' ');
    return h.games[0] + '–' + h.games[1] + (h.tiebreak ? ' (' + h.tiebreak[0] + '–' + h.tiebreak[1] + ')' : '');
  }
  const HIST_PAGE = 10;
  let histPage = 0, histMode = null;
  function showHistory(mode, page) {
    const list = $('histList');
    list.textContent = '';
    const rows = CT.loadHistory().filter((h) => mode === 'all' || h.mode === mode);
    const pages = Math.max(1, Math.ceil(rows.length / HIST_PAGE));
    histPage = Math.min(pages - 1, Math.max(0, page !== undefined ? page : mode === histMode ? histPage : 0));
    histMode = mode;
    $('histPager').hidden = pages < 2;
    $('histPageNo').textContent = 'Page ' + (histPage + 1) + ' of ' + pages;
    $('histNewer').disabled = histPage === 0;
    $('histOlder').disabled = histPage === pages - 1;
    for (const h of rows.slice(histPage * HIST_PAGE, (histPage + 1) * HIST_PAGE)) {
      const t = h.totals || {}, name = (id) => (CT.CHARACTERS[id] ? CT.CHARACTERS[id].name : '?');
      const li = document.createElement('li');
      li.className = h.retired ? 'retired' : h.won ? 'won' : 'lost';
      // the row is just the result and level; tapping it opens the match's stats
      const row = document.createElement('button');
      row.type = 'button';
      row.setAttribute('aria-expanded', 'false');
      const res = document.createElement('b');
      res.textContent = (h.retired ? 'Retired ' : h.won ? 'Won ' : 'Lost ') + historyScore(h);
      const lvl = document.createElement('em');
      // the level and the kind of match (one set before match formats)
      const kind = FORMAT_NAMES[h.format] || FORMAT_NAMES.set;
      lvl.textContent = [MODE_NAMES[h.mode], kind].filter(Boolean).join(' · ');
      row.append(res, lvl);
      const d = new Date(h.at);
      const info = [['Date', isNaN(d) ? '–' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })],
        ['Players', name(h.me) + ' vs ' + name(h.opp)],
        ...(h.retired ? [['Retired', RETIRED[h.retired] || '–'], ...(h.score ? [['Game score', h.score.join('–')]] : [])] : []), ['Points played', t.played || '–']];
      const dl = document.createElement('dl');
      dl.className = 'stats';
      dl.hidden = true;
      for (const [k, v] of info) {
        const dt = document.createElement('dt'); dt.textContent = k;
        const dd = document.createElement('dd'); dd.textContent = v;
        dl.append(dt, dd);
      }
      // then you against them (matches from before 2026-12-13 have only yours)
      const tb = document.createElement('table');
      tb.className = 'vs-stats';
      tb.hidden = true;
      vsTable(tb, name(h.opp), matchStatRows(t, h.oppTotals));
      row.addEventListener('click', () => { dl.hidden = tb.hidden = !dl.hidden; row.setAttribute('aria-expanded', String(!dl.hidden)); });
      li.append(row, dl, tb);
      list.append(li);
    }
    $('histEmpty').hidden = rows.length > 0;
  }


  function init() {
    // (a rated quick match the app was closed in counts as lost: rating.js)
    CT.Rating.settleLeftover();
    canvas.addEventListener('pointerdown', onDown, { passive: false });
    canvas.addEventListener('pointermove', onMove, { passive: false });
    canvas.addEventListener('pointerup', onUp, { passive: false });
    canvas.addEventListener('pointercancel', () => { touch = null; swipeOver(); });
    window.addEventListener('resize', () => { if (game) layout(); });
    document.addEventListener('visibilitychange', () => {
      // (the CPU rally behind the menu isn't a match, so there's nothing to pause)
      // (a phone with the game in the background isn't counted as online)
      watchOnline(!document.hidden);
      if (document.hidden) { if ($('menu').hidden && $('lobby').hidden) setPaused(true); if (audio) audio.suspend(); if (rainEl) rainEl.pause(); }
      else {
        if (audio) audio.resume();
        wakeRain();
        // the phone may have wiped what was painted once and kept (the 3D
        // textures, the sky, the billboard, the menu portraits) while away
        CT.refreshRenderer(renderer); drawPortraits();
        checkBuild(); reloadIfNewBuild();
      }
    });
    sayUpdated();
    watchOnline(!document.hidden);
    setInterval(askOnline, ONLINE_ASK);
    checkBuild();
    setInterval(() => { if (!document.hidden) checkBuild(); }, 5 * 60 * 1000);
    // closing the trophies or help sheet lands back on the menu
    for (const id of ['trophies', 'help', 'news', 'credits', 'settings', 'practice']) new MutationObserver(reloadIfNewBuild).observe($(id), { attributes: true, attributeFilter: ['hidden'] });
    document.querySelectorAll('.pick').forEach((b) => b.addEventListener('click', () => pickChar(b.dataset.char)));
    // the chips picked, and what Play will start
    const litTile = () => {
      document.querySelectorAll('[data-level]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.level === level)));
      document.querySelectorAll('[data-format]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.format === format)));
      $('playWhat').textContent = playWhat();
    };
    pickLevel = (id) => {
      level = id;
      try { localStorage.setItem('ct.level', id); } catch (e) { /* storage is optional */ }
      litTile();
    };
    pickFormat = (id) => {
      format = id;
      try { localStorage.setItem('ct.format', id); } catch (e) { /* storage is optional */ }
      litTile();
    };
    if (installed) document.body.classList.add('installed');
    pickLevel(level);
    document.querySelectorAll('[data-auto]').forEach((b) => b.addEventListener('click', () => setAutoMove(!autoMove)));
    setAutoMove(autoMove);
    document.querySelectorAll('[data-music]').forEach((b) => b.addEventListener('click', () => setMusic(b.dataset.music)));
    document.querySelectorAll('[data-show]').forEach((b) => b.addEventListener('click', () => setShown(b.dataset.show, !shown[b.dataset.show])));
    document.querySelectorAll('[data-style]').forEach((b) => b.addEventListener('click', () => setStyle(b.dataset.style)));
    document.querySelectorAll('[data-sfx]').forEach((b) => b.addEventListener('click', () => { ensureAudio(); setSfx(muted); }));
    setSfx(!muted);
    const setHaptics = (on) => {
      haptics = on;
      try { localStorage.setItem('ct.haptics', on ? '1' : '0'); } catch (e) { /* storage is optional */ }
      document.querySelectorAll('[data-haptics]').forEach((b) => b.setAttribute('aria-pressed', String(on)));
      if (on) buzz(14);   // a sample of what it feels like
    };
    pickRows();
    // Sound: Real (recordings), Cyberpunk (the made-up sounds) or Off. Off
    // is the same as the pause menu's Sound switch.
    document.querySelectorAll('[data-sound]').forEach((b) => b.addEventListener('click', () => {
      const v = b.dataset.sound;
      if (v !== 'off') {
        realSounds = v === 'real';
        try { localStorage.setItem('ct.realsfx', realSounds ? '1' : '0'); } catch (e) { /* storage is optional */ }
      }
      ensureAudio();
      setSfx(v !== 'off');
      // a sample of what it sounds like now
      if (v !== 'off') realSfx('hit', { side: me, kmh: 110, x: 0, y: 0, z: 1 });
    }));
    showSound();
    document.querySelectorAll('[data-ball-look]').forEach((b) => b.addEventListener('click', () => setBall(b.dataset.ballLook)));
    document.querySelectorAll('[data-ballcam]').forEach((b) => {
      b.setAttribute('aria-pressed', String(ballCamOn));
      b.addEventListener('click', () => {
        ballCamOn = !ballCamOn;
        try { localStorage.setItem('ct.ballcam', ballCamOn ? '1' : '0'); } catch (e) { /* storage is optional */ }
        b.setAttribute('aria-pressed', String(ballCamOn));
      });
    });
    document.querySelectorAll('[data-haptics]').forEach((b) => {
      b.setAttribute('aria-pressed', String(haptics));
      b.hidden = !navigator.vibrate;   // (iPhones can't buzz from a web page)
      b.addEventListener('click', () => setHaptics(!haptics));
    });
    document.querySelectorAll('[data-announcer]').forEach((b) => {
      b.setAttribute('aria-pressed', String(announcer));
      b.addEventListener('click', () => {
        announcer = !announcer;
        try { localStorage.setItem('ct.announcer', announcer ? '1' : '0'); } catch (e) { /* storage is optional */ }
        b.setAttribute('aria-pressed', String(announcer));
        // a sample of the voice
        if (announcer) { ensureAudio(); announce('Ace'); }
      });
    });
    document.querySelectorAll('[data-ptab]').forEach((b) => b.addEventListener('click', () => { pauseTab = b.dataset.ptab; showPauseTab(pauseTab); }));
    $('friendPill').addEventListener('click', () => {
      if (!net) return;
      showFriend(!!net.hideFriend);
      setPaused(true);   // (the menu says who you're playing too)
    });
    // (in a match the button shows whether the page really is full screen, so it flips that)
    document.querySelectorAll('[data-full]').forEach((b) => b.addEventListener('click', () => setFull(b.getAttribute('aria-pressed') !== 'true')));
    const onFullChange = () => showFull(inMatch() ? isFullscreen() : fullOn);
    document.addEventListener('fullscreenchange', onFullChange);
    document.addEventListener('webkitfullscreenchange', onFullChange);
    // the setting does nothing where pages can't go full screen (iPhone)
    document.querySelectorAll('[data-full]').forEach((b) => { b.hidden = !canFull; });
    setupInstall();
    // A tile starts that level and format at once. A saved match would be
    // retired by a new one, so then it takes a second tap.
    $('play').addEventListener('click', () => {
      const b = $('play');
      if (loadSaved() && armedTile !== b) { armPlay(b); return; }
      armPlay(null);
      ensureAudio(); startMatch();
    });
    document.querySelectorAll('[data-level]').forEach((b) => b.addEventListener('click', () => pickLevel(b.dataset.level)));
    document.querySelectorAll('[data-format]').forEach((b) => b.addEventListener('click', () => pickFormat(b.dataset.format)));
    $('resumeMatch').addEventListener('click', () => { ensureAudio(); resumeMatch(); });
    $('rematch').addEventListener('click', startMatch);
    $('toMenu').addEventListener('click', () => showMenu());
    $('endTut').addEventListener('click', () => { ensureAudio(); startTutorial(); });
    $('pauseBtn').addEventListener('click', () => setPaused(true));
    document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
    $('camBtn').addEventListener('click', () => setView(view === 'first' ? 'chase' : 'first'));
    document.addEventListener('keydown', (e) => {
      if ((e.key === 'c' || e.key === 'C') && e.target === document.body) setView(view === 'first' ? 'chase' : 'first');
    });
    setView(view);
    document.querySelectorAll('[data-gfx]').forEach((b) => b.addEventListener('click', () => setGfx(b.dataset.gfx)));
    renderer.onAuto = showShadows;   // (Auto graphics took a step)
    setGfx(gfx);
    document.querySelectorAll('[data-theme]').forEach((b) => b.addEventListener('click', () => setTheme(b.dataset.theme)));
    // the menu's court pill steps through the themes: Rain 3D, Concrete 3D, Cyberpunk
    $('courtPill').addEventListener('click', () => {
      const order = ['rain', 'concrete', 'cyberpunk'];
      setTheme(order[(order.indexOf(theme) + 1) % order.length]);
    });
    setTheme(theme);
    document.querySelectorAll('[data-ball]').forEach((b) => b.addEventListener('click', () => setBall(ballLook === 'real' ? 'neon' : 'real')));
    setBall(ballLook);
    document.querySelectorAll('[data-storm]').forEach((b) => b.addEventListener('click', () => setStorm(!stormOn)));
    setStorm(stormOn);
    document.querySelectorAll('[data-models]').forEach((b) => b.addEventListener('click', () => setModels(!models3d)));
    setModels(models3d);
    document.querySelectorAll('[data-shadows]').forEach((b) => b.addEventListener('click', () => setShadows(!shadowsOn)));
    $('resume').addEventListener('click', () => setPaused(false));
    // the red ring by the pause button starts filming; tapped again, it stops and saves
    $('recBtn').addEventListener('click', () => { if (rec) stopRec(); else startRec(); });
    // (a browser that can't record has no Record button to show or hide)
    document.querySelectorAll('[data-show="recbtn"]').forEach((b) => { b.hidden = !recType; });
    updateRecUi();
    // Restart: the same players and level from 0–0. The match so far goes in
    // the history as retired, like one replaced from the menu, so it takes a
    // second tap.
    $('restart').addEventListener('click', () => {
      const now = performance.now();
      if (now - restartArmed > 4000) {
        restartArmed = now;
        $('restart').firstChild.textContent = 'Tap again to restart';
        $('restartNote').textContent = 'The score so far is lost';
        return;
      }
      restartArmed = 0;
      startMatch(savedLevel);
    });
    // the match stays saved, so the menu offers to resume it
    // Online it ends the other player's match too, so it takes a second tap.
    $('quit').addEventListener('click', () => {
      const now = performance.now();
      if (net && now - quitArmed > 4000) {
        quitArmed = now;
        $('quit').firstChild.textContent = 'Tap again to leave';
        return;
      }
      leaveFullscreen(); showMenu();
    });
    const helpTab = (id) => {
      document.querySelectorAll('[data-help]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.help === id)));
      document.querySelectorAll('[data-help-part]').forEach((el) => { el.hidden = el.dataset.helpPart !== id; });
      $('help').scrollTop = 0;
    };
    document.querySelectorAll('[data-help]').forEach((b) => b.addEventListener('click', () => helpTab(b.dataset.help)));
    $('howBtn').addEventListener('click', () => { helpTab('shots'); $('help').hidden = false; });
    $('tutBtn').addEventListener('click', () => { ensureAudio(); startTutorial(); });
    $('helpTut').addEventListener('click', () => { $('help').hidden = true; ensureAudio(); startTutorial(); });
    $('helpClose').addEventListener('click', () => { $('help').hidden = true; });
    $('helpPractice').addEventListener('click', () => { $('help').hidden = true; showPractice(); });
    $('practiceBtn').addEventListener('click', showPractice);
    $('practiceClose').addEventListener('click', () => { $('practice').hidden = true; });
    $('practiceTut').addEventListener('click', () => { $('practice').hidden = true; ensureAudio(); startTutorial(); });
    $('pickShot').addEventListener('click', () => { leaveFullscreen(); showMenu(); showPractice(); });
    SHOT_TYPES.forEach((T) => {
      const b = document.createElement('button');
      b.dataset.shot = T.id;
      const small = document.createElement('small');
      small.textContent = T.sub;
      b.append(T.title, small);
      b.addEventListener('click', () => { ensureAudio(); startPractice(T.id); });
      $('practiceShots').appendChild(b);
    });
    document.querySelectorAll('[data-wing]').forEach((b) => b.addEventListener('click', () => {
      practiceWing = b.dataset.wing;
      try { localStorage.setItem('ct.pwing', practiceWing); } catch (e) { /* storage is optional */ }
      document.querySelectorAll('[data-wing]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }));
    $('achBtn').addEventListener('click', () => showTrophies('ach'));
    $('statsBtn').addEventListener('click', () => showTrophies('stats'));
    $('achClose').addEventListener('click', () => { $('trophies').hidden = true; });
    // Settings tabs: show one page at a time (it stays on the last one picked)
    const showSetTab = (k) => {
      document.querySelectorAll('[data-stab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.stab === k)));
      document.querySelectorAll('[data-spage]').forEach((pg) => { pg.hidden = pg.dataset.spage !== k; });
      $('settings').scrollTop = 0;
    };
    document.querySelectorAll('[data-stab]').forEach((b) => b.addEventListener('click', () => showSetTab(b.dataset.stab)));
    $('settingsBtn').addEventListener('click', () => { $('settings').hidden = false; $('settings').scrollTop = 0; });
    $('settingsClose').addEventListener('click', () => { $('settings').hidden = true; });
    $('newsBtn').addEventListener('click', showNews);
    $('newsNote').addEventListener('click', showNews);
    $('newsClose').addEventListener('click', () => { $('news').hidden = true; });
    $('creditsBtn').addEventListener('click', () => { $('credits').hidden = false; $('credits').scrollTop = 0; });
    $('creditsClose').addEventListener('click', () => { $('credits').hidden = true; });
    newsNote();
    window.addEventListener('popstate', onBack);
    document.querySelectorAll('[data-stats]').forEach((b) => b.addEventListener('click', () => showStats(b.dataset.stats)));
    $('histNewer').addEventListener('click', () => showHistory(statMode, histPage - 1));
    $('histOlder').addEventListener('click', () => showHistory(statMode, histPage + 1));
    $('quickBtn').addEventListener('click', quickMatch);
    $('friendBtn').addEventListener('click', () => { leaveOnline(true); lobby('Create a room and send its code to a friend, or join with the code they send you.', '', false, { friend: true }); });
    $('lobbyRetry').addEventListener('click', () => { const f = lobbyRetry; if (f) f(); });
    showProfile();
    $('nameInput').addEventListener('input', () => {
      profile = { name: $('nameInput').value.slice(0, CT.Net.NAME_MAX), pic: profile.pic };
      saveProfile();
    });
    // tidied up (spaces, odd characters) once you're done typing
    $('nameInput').addEventListener('change', () => { profile = CT.Net.cleanProfile(profile); saveProfile(); showProfile(); });
    $('picBtn').addEventListener('click', () => $('picFile').click());
    $('picClear').addEventListener('click', () => { profile = { name: profile.name, pic: '' }; saveProfile(); showProfile(); });
    $('picFile').addEventListener('change', () => { pickPicture($('picFile').files[0]); $('picFile').value = ''; });
    $('hostBtn').addEventListener('click', () => hostRoom());
    $('joinBtn').addEventListener('click', () => { leaveOnline(true); lobby('Enter the 4-letter code your friend sees.', '', true); $('codeInput').value = ''; $('codeInput').focus(); });
    $('lobbyGo').addEventListener('click', () => {
      const code = $('codeInput').value.toUpperCase().replace(/[^A-Z]/g, '');
      if (code.length === 4) { if (lobbyMode === 'racquet') joinRacquet(code); else joinRoom(code); return; }
      // say why nothing happened
      const el = $('lobbyText');
      el.textContent = code.length ? `A code is 4 letters. That's ${code.length}.` : 'Type the 4-letter code first.';
      el.classList.add('err'); el.classList.remove('busy');
      $('codeInput').classList.add('bad');
      $('codeInput').focus();
    });
    $('codeInput').addEventListener('input', () => $('codeInput').classList.remove('bad'));
    $('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('lobbyGo').click(); });
    $('lobbyCancel').addEventListener('click', () => {
      if (lobbyMode === 'racquet') { lobbyMode = null; if (rk && !rk.linked) unlinkRacquet(); leaveRacquet(); }
      showMenu();
    });
    $('rkHost').addEventListener('click', hostRacquet);
    $('rkJoin').addEventListener('click', beRacquet);
    $('rkAim').addEventListener('click', () => {
      const s = rkSide;
      if (!s || !s.sensors) return;
      const ok = s.sensors.recentre();
      $('rkAim').classList.toggle('primary', !ok);
      $('rkSwing').textContent = ok ? 'Aimed. Swing away: straight at the screen goes down the middle.' : "Can't tell which way the phone points yet. Hold it level, pointing at the screen, and tap Aim again.";
      buzz(ok ? 20 : [20, 60, 20]);
    });
    $('rkLeave').addEventListener('click', () => { leaveRacquet(); showMenu(); });
    $('racquet').addEventListener('pointerdown', (e) => {
      if (e.target.closest && e.target.closest('button')) return;
      e.preventDefault();
      if (rkSide && rkSide.linked) { rkSide.link.send({ t: 'tap' }); buzz(15); }
    });
    window.addEventListener('pagehide', () => { if (net) retireMatch('me'); leaveOnline(true); });
    document.addEventListener('focusout', () => setTimeout(reloadIfNewBuild, 0));
    pickChar(humanChar);
    showMenu();
    let demoDone = true;
    try { demoDone = localStorage.getItem('ct.demo') === '1'; } catch (e) { /* storage is optional */ }
    if (!seen && !demoDone && !loadSaved() && !new URLSearchParams(location.search).has('menu')) startDemo();
    for (const k in shown) setShown(k, shown[k]);
    setMusic(music, true);
    setFull(fullOn);
    const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    fontsReady.then(() => { drawPortraits(); if (game) layout(); });
    drawPortraits();
    requestAnimationFrame(frame);
    // show the page (index.html hides it while booting) once the first
    // frame is drawn, so the set-up menu and the court appear together
    requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.remove('boot')));
    window.__CT_GAME = () => game;   // handy for debugging in the console
    window.__cam = renderer.cam;
  }

  init();
})();
