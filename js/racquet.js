// A phone in your hand as the racquet (a trial): its motion sensors spot a
// swing, and the swing becomes a shot as CT.requestSwipe takes it, so the
// game plays it just like a swipe. The phone links to the game screen
// through the online relay with a room code (main.js), and automove does
// the running. The sums here need no page, so they're tested on their own.
//
// The racquet is the phone held by its bottom edge, its top pointing out
// like the racquet's head. How fast and which way that head moves is the
// spin rate crossed with the phone's long axis: turning the phone around
// its own long axis (a twist of the wrist) doesn't move the head, so it
// doesn't count, however the phone is gripped.
(function () {
  const CT = (window.CT = window.CT || {});
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const RAD = Math.PI / 180;

  // Head speed (rad/s: metres a second per metre of racquet) that counts as
  // a swing, and what it means. A gentle swing of a phone is about 6, a
  // brisk one 12-15. Tuned on nobody's arm yet: the racquet phone shows each
  // swing's speed so these can be set from real swings.
  const ON = 4;          // above this a swing may be starting
  const MIN = 6.5;       // a swing whose fastest moment is slower is just moving the phone about
  const PACE_LO = 6.5, PACE_HI = 15;   // pace 0..1
  const OVER_LO = 24, OVER_HI = 32;    // swung too hard: the ball flies long
  const END = 0.55;      // the swing is over once the head is this much slower than its fastest
  const MAX_LEN = 0.5;   // s: or this long after it started
  const REST = 0.35;     // s after a swing before the next can start (the follow-through and the arm coming back)
  const AIM_GAIN = 1.2;  // a head moving this many times AIM_FULL off straight aims at the sideline...
  const AIM_MAX = 0.9;   // ...up to this many radians off straight
  const LOB = 0.6;       // steeply up and not fast is a lob

  // The phone's orientation (deviceorientation's alpha, beta, gamma, in
  // degrees) as the matrix taking the phone's axes to the world's (x east,
  // y north, z up): Rz(alpha) Rx(beta) Ry(gamma).
  function orientMatrix(alpha, beta, gamma) {
    const a = (alpha || 0) * RAD, b = (beta || 0) * RAD, g = (gamma || 0) * RAD;
    const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
    return [
      cA * cG - sA * sB * sG, -sA * cB, cA * sG + sA * sB * cG,
      sA * cG + cA * sB * sG, cA * cB, sA * sG - cA * sB * cG,
      -cB * sG, sB, cB * cG,
    ];
  }
  const apply = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];

  // The racquet head's velocity in the world (per metre of racquet), from a
  // devicemotion rotationRate (deg/s: alpha about the phone's z, beta about
  // its x, gamma about its y) and the orientation matrix: spin x long axis.
  function headVelocity(rate, R) {
    const wx = (rate.beta || 0) * RAD, wz = (rate.alpha || 0) * RAD;
    return apply(R || [1, 0, 0, 0, 1, 0, 0, 0, 1], [-wz, 0, wx]);
  }

  // Straight ahead (towards the game screen) as a level unit vector: where
  // the top of the phone points, or if it points up or down, where its back
  // faces. Null if neither tells.
  function forwardOf(R) {
    for (const v of [[R[1], R[4]], [-R[2], -R[5]]]) {
      const n = Math.hypot(v[0], v[1]);
      if (n > 0.35) return [v[0] / n, v[1] / n];
    }
    return null;
  }

  // Spots swings in a stream of samples. feed(t (s), v (head velocity))
  // gives back a swing once one is over: { t (the fastest moment, which is
  // when the ball is struck), speed, v (the head's velocity then) }, or null.
  // `fwd`, when known, throws out a swing whose head went backwards (a
  // takeback), unless it was coming down like a smash.
  function createDetector() {
    let cur = null, restUntil = -Infinity;
    return {
      fwd: null,
      feed(t, v) {
        const s = Math.hypot(v[0], v[1], v[2]);
        if (!cur) {
          if (s < ON || t < restUntil) return null;
          cur = { t0: t, t, speed: s, v };
          return null;
        }
        if (s > cur.speed) { cur.t = t; cur.speed = s; cur.v = v; }
        if (s > cur.speed * END && t - cur.t0 < MAX_LEN) return null;
        const sw = cur;
        cur = null;
        if (sw.speed < MIN) return null;
        if (this.fwd) {
          const ahead = sw.v[0] * this.fwd[0] + sw.v[1] * this.fwd[1];
          if (ahead < -0.3 * sw.speed && sw.v[2] > -0.5 * sw.speed) return null;
        }
        restUntil = t + REST;
        return { t: sw.t, speed: sw.speed, v: sw.v };
      },
    };
  }

  // A swing as a shot (CT.Swing.toInput, js/swing.js). `fwd`
  // is straight ahead; without it every shot goes straight.
  // Faster = more pace (and past OVER_LO, long); the head moving up is
  // topspin, moving down a slice; steeply up and not fast, a lob; the way
  // the head is moving across is the aim.
  function shotOf(sw, fwd) {
    const v = sw.v, s = Math.max(1e-6, sw.speed);
    const up = v[2] / s;
    const pace = clamp((s - PACE_LO) / (PACE_HI - PACE_LO), 0, 1);
    const over = clamp((s - OVER_LO) / (OVER_HI - OVER_LO), 0, 1);
    let dir = 0;
    if (fwd) {
      const ahead = v[0] * fwd[0] + v[1] * fwd[1];
      const right = v[0] * fwd[1] - v[1] * fwd[0];
      dir = clamp(Math.atan2(right, Math.max(Math.abs(ahead), 0.2 * s)) * AIM_GAIN, -AIM_MAX, AIM_MAX);
    }
    const lob = up > LOB && pace < 0.6;
    return CT.Swing.toInput({ pace, over, spin: up, aim: dir, lob });
  }

  // In words, for the racquet phone's screen, e.g. 'speed 11 · topspin · 8° right'.
  function describe(sw, shot) {
    const deg = Math.round(Math.abs(shot.smash.aim) * 57.3);
    return 'speed ' + sw.speed.toFixed(1) + ' · ' + (shot.lob ? 'lob' : shot.spinDir < 0 ? 'slice' : 'topspin')
      + ' · ' + Math.round(shot.pace * 100) + '% pace' + (shot.over > 0 ? ' · too hard' : '')
      + ' · ' + (deg < 3 ? 'straight' : deg + '° ' + (shot.smash.aim > 0 ? 'right' : 'left'));
  }

  // ---- on the racquet phone ----
  // iPhones ask before a page may read the motion sensors, and only from a
  // tap; true if allowed (or nothing asks).
  async function askSensors() {
    try {
      for (const E of [window.DeviceMotionEvent, window.DeviceOrientationEvent]) {
        if (E && typeof E.requestPermission === 'function' && (await E.requestPermission()) !== 'granted') return false;
      }
      return !!window.DeviceMotionEvent;
    } catch (e) { return false; }
  }

  // Start reading the sensors. onSwing(swing, shot, agoMs) once each swing
  // is over (agoMs: how long ago its fastest moment was). Gives back
  // { recentre() (straight ahead is where the phone points now; true if it
  // could tell), aimed (), heard (any sensor data yet), stop() }.
  function listen(onSwing) {
    let R = null;
    const det = createDetector();
    const st = { heard: false };
    const onOrient = (e) => { if (e.beta !== null) R = orientMatrix(e.alpha, e.beta, e.gamma); };
    const onMotion = (e) => {
      const r = e.rotationRate;
      if (!r || r.alpha === null) return;
      st.heard = true;
      const now = performance.now();
      const sw = det.feed((e.timeStamp > 0 ? e.timeStamp : now) / 1000, headVelocity(r, R));
      if (sw) onSwing(sw, shotOf(sw, det.fwd), Math.max(0, now - sw.t * 1000));
    };
    window.addEventListener('deviceorientation', onOrient);
    window.addEventListener('devicemotion', onMotion);
    return {
      get heard() { return st.heard; },
      aimed: () => !!det.fwd,
      recentre() { const f = R && forwardOf(R); if (f) det.fwd = f; return !!f; },
      stop() { window.removeEventListener('deviceorientation', onOrient); window.removeEventListener('devicemotion', onMotion); },
    };
  }

  // Keep the racquet phone's screen on (it isn't touched while you swing).
  let lock = null, wantLock = false;
  async function keepAwake(on) {
    wantLock = on;
    try {
      if (on && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); }
      else if (!on && lock) { lock.release(); lock = null; }
    } catch (e) { /* not allowed now: tried again when the page comes back */ }
  }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', () => { if (wantLock && document.visibilityState === 'visible') keepAwake(true); });

  CT.Racquet = { ON, MIN, PACE_LO, PACE_HI, OVER_LO, REST, orientMatrix, headVelocity, forwardOf, createDetector, shotOf, describe, askSensors, listen, keepAwake };
})();
