// Camera swing (trial): the front camera or webcam watches the player, a
// small body-tracking model (MediaPipe Pose, run in the browser) finds their
// wrists, and a fast swing of either arm becomes a shot, timed at the
// moment the arm was moving fastest. No picture leaves the device: frames
// go from the camera straight into the model on this page and are dropped.
//
// What a swing means (the player's own view, so the camera picture is
// mirrored first):
//   speed      the wrist's peak speed, in shoulder widths a second -> pace
//   up / down  low to high is topspin, high to low is a slice (or a smash
//              on a high ball, as a swipe either way is)
//   across     a swing pulled across the body goes the way it's pulled
//              (cross court); one swung up and out goes the other way
//   slow + up  a slow, steep upward swing is a lob
//   length     a short, compact swing drops the ball short; from about two
//              shoulder widths of travel it goes deep
// Timing: the shot is played the moment the swing is seen, and `lag` says
// how long ago the fastest moment really was, so the camera's and the
// model's delay doesn't make every swing late (see swingLead in game.js).
//
// CT.CamSwing.start(onSwing, el) / stop(). onSwing(input) gets an input as
// CT.requestSwipe takes it. `el` is a box the camera preview is shown in.
(function () {
  const CT = (window.CT = window.CT || {});
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const Q = new URLSearchParams(location.search);

  // landmarks (MediaPipe Pose's 33-point body)
  const NOSE = 0, L_SH = 11, R_SH = 12, L_WR = 15, R_WR = 16;

  // Speeds are in shoulder widths a second, so standing nearer or further
  // from the camera doesn't change them. (Shoulders are about 0.4 m apart:
  // 10 is about 4 m/s at the wrist.)
  const START = 4.5;   // a wrist this fast has started a swing
  const SLOW = 0;      // pace 0 at this peak...
  const FAST = 11;     // ...full pace from this one
  const OVER = 24;     // overhit (long) starts here, as a swipe's does past 7 screens/s
  const LOB_SPEED = 7.5, LOB_STEEP = 0.75;   // a lob: slower than this, rising this steeply
  const REFRACT = 450; // ms after a swing before another can start
  const AIM_MAX = 0.55; // radians (CT.AIM_FULL is the sideline)
  const SHORT = 0.8, DEEP = 2.2; // swing travel (shoulder widths): depth 0 to 1
  // How long a frame takes to reach the page before the model sees it, on
  // top of what the browser reports (?camlag=ms changes it, to tune timing).
  const CAM_LAG = (Number(Q.get('camlag')) || 40) / 1000;
  const READOUT = Q.has('camswing');

  let st = null;   // the running session

  const base = new URL('.', document.baseURI).href;
  // The tracking runs in a worker (camtrack.js), so the game's frames never
  // wait for it. `send(video, ts, shot)` hands it a picture when it's free
  // (a picture that comes while it's busy is skipped), and its answer goes
  // to the session's onPose.
  let workerP = null;
  function loadTracker() {
    if (!workerP) {
      workerP = new Promise((resolve, reject) => {
        const w = new Worker(base + 'js/camtrack.js', { type: 'module' });
        w.onmessage = (e) => {
          const m = e.data;
          if (m.t === 'ready') resolve(w);
          else if (m.t === 'err') reject(new Error(m.why));
          else if (m.t === 'pose') { busy = false; if (st && st.onPose) st.onPose(m.lm && m.lm.map(([x, y, v]) => ({ x, y, visibility: v })), m.shot, m.ms); }
        };
        w.onerror = (e) => reject(e);
        w.postMessage({ t: 'init', base });
      });
      workerP.catch(() => { workerP = null; });
    }
    return workerP;
  }
  let busy = false;
  const tracker = (w) => ({
    send(video, ts, shot) {
      if (busy) return;
      busy = true;
      createImageBitmap(video).then((bmp) => w.postMessage({ t: 'frame', bmp, ts, shot }, [bmp]), () => { busy = false; });
    },
  });

  // ---- turning a tracked swing into a shot ----
  // `sw`: { peak (shoulder widths/s), dx, dy (the swing's travel in shoulder
  // widths, player's view, +x = their right, +y = up), len (its length),
  // steep (0..1: how much of it is up or down), high (it started above the
  // head) }.
  function swingToInput(sw) {
    const pace = clamp((sw.peak - SLOW) / (FAST - SLOW), 0, 1);
    const over = clamp((sw.peak - OVER) / 6, 0, 1);
    const spinDir = sw.dy >= -0.15 || sw.high ? 1 : -1;
    const lob = spinDir > 0 && !sw.high && sw.peak < LOB_SPEED && sw.steep > LOB_STEEP;
    // across (steep 0) goes the way it's pulled; straight up (steep 1) the other way
    const across = Math.sign(sw.dx) || 1;
    const aim = clamp(across * (0.45 - sw.steep) * 1.6, -1, 1) * AIM_MAX;
    // a smash goes the way the arm comes through
    const smash = { aim: clamp(sw.dx / Math.max(0.5, Math.hypot(sw.dx, sw.dy)), -1, 1) * AIM_MAX };
    const depth = lob ? 1 : clamp((sw.len - SHORT) / (DEEP - SHORT), 0, 1);
    const input = { aim, pace, over, spinDir, curve: 0, depth, lob, smash };
    if (lob) input.lead = 0.15;
    return input;
  }

  // ---- the camera and the model ----
  async function start(onSwing, el) {
    stop();
    const me = (st = { onSwing, el, hist: [], swing: null, quietUntil: 0, lastSeen: 0, frames: 0, ms: 0 });
    status('Starting the camera…');
    let stream;
    try {
      // (as many pictures a second as it gives: the timing is only as fine as that)
      const want = { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60 } };
      stream = await navigator.mediaDevices.getUserMedia({ video: want, audio: false })
        .catch((e) => (e && e.name === 'OverconstrainedError' ? navigator.mediaDevices.getUserMedia({ video: true, audio: false }) : Promise.reject(e)));
    } catch (e) {
      if (st === me) { status(e && e.name === 'NotAllowedError' ? 'Camera blocked. Allow it for this site to swing with the camera' : 'No camera found'); }
      return false;
    }
    if (st !== me) { stream.getTracks().forEach((t) => t.stop()); return false; }
    me.stream = stream;
    const video = (me.video = document.createElement('video'));
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    const view = (me.view = document.createElement('canvas'));
    view.width = 160; view.height = 120;
    el.replaceChildren(view);
    el.hidden = false;
    try { await video.play(); } catch (e) { /* plays once allowed */ }
    status('Loading body tracking…');
    let w;
    try { w = await loadTracker(); } catch (e) { if (st === me) status("Body tracking couldn't load"); return false; }
    if (st !== me) return false;
    busy = false;
    me.model = tracker(w);
    me.onPose = (lm, shot, ms) => { if (st === me) pose(me, lm, shot, ms); };
    status('Stand back until your head, arms and hips are in the picture');
    const step = (now, meta) => {
      if (st !== me) return;
      frame(me, now, meta);
      me.raf = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(step) : requestAnimationFrame((t) => step(t));
    };
    step(performance.now());
    return true;
  }

  function stop() {
    if (!st) return;
    const s = st;
    st = null;
    if (s.stream) s.stream.getTracks().forEach((t) => t.stop());
    if (s.video) s.video.srcObject = null;
    if (s.el) { s.el.hidden = true; s.el.replaceChildren(); }
  }

  function status(text) {
    if (!st || !st.el) return;
    st.el.dataset.note = text || '';
  }

  let lastTs = 0;
  // each camera picture: show it, and hand it to the tracker
  function frame(s, now, meta) {
    const v = s.video;
    if (v.readyState < 2) return;
    // when this picture was really taken (performance.now() time)
    const shot = meta && Number.isFinite(meta.captureTime) ? meta.captureTime : (meta && meta.expectedDisplayTime ? now - 16 : performance.now() - 33);
    const ts = Math.max(lastTs + 1, Math.round(performance.now()));
    lastTs = ts;
    s.at = shot;
    draw(s, s.lm);
    s.model.send(v, ts, shot);
  }

  // where the body was in the picture taken at `shot`
  function pose(s, lm, shot, ms) {
    const v = s.video;
    s.ms += ms; s.frames++;
    s.lm = lm;
    if (!lm || lm[L_SH].visibility < 0.5 || lm[R_SH].visibility < 0.5) {
      if (performance.now() - s.lastSeen > 800) status('Step into the picture: head, both arms and hips');
      s.hist.length = 0; s.swing = null;
      return;
    }
    if (performance.now() - s.lastSeen > 800) status('');
    s.lastSeen = performance.now();
    // the player's view: mirror x; y up; in shoulder widths
    const aspect = v.videoWidth / Math.max(1, v.videoHeight);
    const P = (i) => ({ x: (1 - lm[i].x) * aspect, y: -lm[i].y, ok: lm[i].visibility > 0.3 });
    const ls = P(L_SH), rs = P(R_SH);
    const sw = Math.max(0.05, Math.hypot(ls.x - rs.x, ls.y - rs.y));
    const mid = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
    const nose = P(NOSE);
    const body = (p) => ({ x: (p.x - mid.x) / sw, y: (p.y - mid.y) / sw, ok: p.ok });
    const h = { t: shot, w: [body(P(L_WR)), body(P(R_WR))], head: (nose.y - mid.y) / sw };
    s.hist.push(h);
    while (s.hist.length > 12) s.hist.shift();
    track(s, h);
    if (READOUT) readout(s);
  }

  // speed of wrist i between the last two frames, shoulder widths a second
  function speedOf(s, i) {
    const n = s.hist.length;
    if (n < 2) return 0;
    const a = s.hist[n - 2], b = s.hist[n - 1];
    if (!a.w[i].ok || !b.w[i].ok) return 0;
    const dt = Math.max(0.008, (b.t - a.t) / 1000);
    return Math.hypot(b.w[i].x - a.w[i].x, b.w[i].y - a.w[i].y) / dt;
  }

  function track(s, h) {
    const now = performance.now();
    const v = [speedOf(s, 0), speedOf(s, 1)];
    s.v = v;
    if (!s.swing) {
      if (now < s.quietUntil) return;
      const i = v[0] > v[1] ? 0 : 1;
      if (v[i] < START) return;
      const from = s.hist[Math.max(0, s.hist.length - 2)];
      s.swing = { i, from: from.w[i], high: from.w[i].y > h.head + 0.1, peak: v[i], peakT: (from.t + h.t) / 2, peakAt: h.w[i], frames: 1 };
      return;
    }
    const sw = s.swing, i = sw.i;
    sw.frames++;
    if (v[i] > sw.peak) { sw.peak = v[i]; const n = s.hist.length; sw.peakT = (s.hist[n - 2].t + h.t) / 2; sw.peakAt = h.w[i]; }
    // the swing is over once the wrist has slowed well down (or after 0.5 s)
    if (v[i] > Math.max(START * 0.6, sw.peak * 0.45) && sw.frames < 16 && h.t - sw.peakT < 500) return;
    const end = h.w[i];
    const dx = end.x - sw.from.x, dy = end.y - sw.from.y;
    const len = Math.hypot(dx, dy);
    s.swing = null;
    s.quietUntil = now + REFRACT;
    if (len < 0.8) return;   // a twitch, not a swing
    const shape = { peak: sw.peak, dx, dy, len, steep: Math.abs(dy) / len, high: sw.high };
    const input = swingToInput(shape);
    // played now, timed from the fastest moment
    input.lag = clamp((now - sw.peakT) / 1000 + CAM_LAG, 0, 0.35);
    s.last = { ...shape, input };
    if (s.onSwing) s.onSwing(input);
  }

  function draw(s, lm) {
    const c = s.view, g = c.getContext('2d');
    g.save();
    g.translate(c.width, 0); g.scale(-1, 1);
    g.drawImage(s.video, 0, 0, c.width, c.height);
    g.restore();
    if (!lm) return;
    const pt = (i, col, r) => {
      if (lm[i].visibility < 0.3) return;
      g.fillStyle = col;
      g.beginPath(); g.arc((1 - lm[i].x) * c.width, lm[i].y * c.height, r, 0, Math.PI * 2); g.fill();
    };
    const hot = s.swing ? (s.swing.i === 0 ? L_WR : R_WR) : -1;
    pt(L_SH, '#0ff', 3); pt(R_SH, '#0ff', 3);
    pt(L_WR, hot === L_WR ? '#ff2bd6' : '#ff0', 4); pt(R_WR, hot === R_WR ? '#ff2bd6' : '#ff0', 4);
  }

  // ?camswing: what the tracking measures, to tune it on a real phone
  function readout(s) {
    let el = document.getElementById('camReadout');
    if (!el) {
      el = document.createElement('div');
      el.id = 'camReadout';
      el.style.cssText = 'position:fixed;left:0;right:0;top:env(safe-area-inset-top,0);z-index:99;pointer-events:none;font:12px monospace;color:#0ff;background:rgba(0,0,0,.6);padding:4px 8px;white-space:pre';
      document.body.append(el);
    }
    const L = s.last;
    el.textContent = 'cam ' + (s.v ? s.v.map((x) => x.toFixed(1)).join(' / ') : '-') + ' sw/s · model ' + (s.ms / Math.max(1, s.frames)).toFixed(0) + ' ms'
      + (L ? '\nlast: peak ' + L.peak.toFixed(1) + ' · pace ' + Math.round(L.input.pace * 100) + '% · ' + (L.input.spinDir > 0 ? 'top' : 'slice') + (L.input.lob ? ' lob' : '')
        + ' · aim ' + L.input.aim.toFixed(2) + ' · steep ' + L.steep.toFixed(2) + ' · len ' + L.len.toFixed(1) + ' · lag ' + Math.round(L.input.lag * 1000) + ' ms' : '');
  }

  // (`_session`: the running session, so a test can stand in a scripted
  // body: replace its model with one whose send() calls onPose)
  CT.CamSwing = { start, stop, swingToInput, running: () => !!st, _session: () => st };
})();
