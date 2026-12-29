// Renderer with two views: a raised chase camera behind the bottom player that
// follows them across the baseline and turns towards the ball, or a
// first-person view from the player's eyes. Plus the billboard, players, ball
// and touch guides, and what is drawn in what order (the court and the
// scenery are drawn by scene2d.js).
(function () {
  const CT = (window.CT = window.CT || {});
  let CALM = false;
  try { CALM = !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* no media queries */ }
  const { COURT } = CT;

  const PAL = {
    line: '#7af6ff', lineGlow: 'rgba(37,217,255,0.35)',
    net: '#ff3fb4', ball: '#e4ff4a', ballGlow: '#c6ff2e',
    guide: '#25d9ff', warn: '#ff3f6c',
  };

  const SPRITE_SCALE = 1.15;   // players a little larger than life so they read on a phone
  const NEAR = 0.4;            // near clipping distance in metres
  const LOT_EDGE = 17.5;       // far edge of the rooftop; open sky beyond it
  const LOT_BACK = -21.5;      // the near edge, behind the bottom baseline

  // Chase-camera framing. Raised high enough that the ball stays visible over
  // your player's head, looking a little past the net.
  // (spring: how quickly it settles, higher = quicker; lead: seconds ahead
  // of a running player; serveIn / serveDown: metres closer and lower while
  // a serve is set up, on a softer spring so the move is slow and smooth)
  const CAM = { back: 7.2, height: 6.4, lookAhead: 13, follow: 0.75, ballPull: 0.45, spring: 3.4, serveSpring: 2.2, lead: 0.25, serveIn: 1.4, serveDown: 0.7 };
  // First-person framing: eyes a little behind the player's centre so the
  // ball stays in view as it comes onto the racket. The head follows the
  // ball all the time, on a spring so it never snaps.
  const EYE = { back: 0.5, height: 1.65, lookAhead: 10, lookZ: 0.75, follow: 8,
    turn: 6, tossTurn: 9,        // spring stiffness of the head (higher = quicker)
    // serving, step the eye back so the toss isn't right in your face
    serveBack: 2.5,
    // while the ball can still come to you the head turns at most this far
    // off straight ahead, so swipes keep aiming down the court; once it's
    // past you the head is free to turn right round after it
    maxTurn: 0.6, pastFrom: -0.3, minPitch: -0.35, ballPitch: 0.7, maxSpin: 4,
    // a ball above smashFrom metres and closer than smashNear metres ahead
    // (fading in over the 0.6 m and 2 m before) doesn't turn the head
    smashFrom: 2.0, smashNear: 4 };

  function createRenderer(canvas) {
    const r = {
      canvas, ctx: canvas.getContext('2d', { alpha: false }),   // opaque: the sky covers every pixel, and the browser can skip blending the canvas
      view: 'chase',   // 'chase' or 'first'
      cam: { x: 0, y: -20, z: 6.4, lx: 0, ly: 0, lz: 0, f: 500, cx: 0, cy: 0, yaw: 0, pitch: 0, ready: false },
      W: 0, H: 0, dpr: 1, top: 92, bottom: 24, hudBottom: 0,
      sky: document.createElement('canvas'),
      glow: {},
      quality: AUTO_START,
      auto: true,      // false once the player picks a Graphics level (setQuality)
      frames: [],
      step: 0,         // where Auto is among its steps (autoSteps)
      tried: [],       // steps whose trial step down didn't help (watchFrameRate)
      trial: null,
      lastT: 0,
      anim: [],
    };
    // Chrome can wipe a canvas the graphics chip held while another app had
    // the screen; the screen canvas is redrawn every frame anyway, but what
    // is painted once and kept (sky, glows, billboard) is painted again
    canvas.addEventListener('contextrestored', () => refresh(r));
    return r;
  }

  // Back from another app (or after a lost canvas): paint again everything
  // that is painted once and kept, here and in the 3D view.
  function refresh(r) {
    r.glow = {};
    if (r.boardTex) r.boardTex.key = undefined;
    if (r.boardPhotoTex) r.boardPhotoTex.key = undefined;
    if (r.W) CT.scene2d.buildSky(r);
    if (r.three && r.three.refresh) r.three.refresh();
  }

  // ---------------- camera maths ----------------
  function setBasis(c) {
    const dx = c.lx - c.x, dy = c.ly - c.y, dz = c.lz - c.z;
    c.yaw = Math.atan2(dx, dy);
    c.pitch = Math.atan2(dz, Math.hypot(dx, dy));
    const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
    c.F = { x: sy * cp, y: cy * cp, z: sp };
    c.R = { x: cy, y: -sy, z: 0 };
    c.U = { x: -sy * sp, y: -cy * sp, z: cp };   // R x F
  }

  function toCam(c, x, y, z) {
    const dx = x - c.x, dy = y - c.y, dz = z - c.z;
    return {
      x: dx * c.R.x + dy * c.R.y,
      y: dx * c.U.x + dy * c.U.y + dz * c.U.z,
      z: dx * c.F.x + dy * c.F.y + dz * c.F.z,
    };
  }

  function fromCamToScreen(c, v) {
    const s = c.f / v.z;
    return { x: c.cx + v.x * s, y: c.cy - v.y * s, s, z: v.z };
  }

  // World point to screen. `behind` is set when the point is behind the camera.
  function proj(r, x, y, z) {
    const c = r.cam;
    const v = toCam(c, x, y, z);
    if (v.z < NEAR) return { x: -9999, y: -9999, s: 0, z: v.z, behind: true };
    return fromCamToScreen(c, v);
  }

  // Pixels per metre for something drawn flat at a world point. It follows
  // the straight-line distance, not the depth along the view, so a glow or
  // line width keeps its size when the head tilts up (depth shrinks as a
  // point drops towards the edge of the view, which would blow it up).
  function sizeAt(r, x, y, z) {
    const c = r.cam;
    return c.f / Math.max(NEAR, Math.hypot(x - c.x, y - c.y, z - c.z));
  }

  // Screen point to a spot on the ground (for tap-to-move).
  function unproject(r, sx, sy) {
    const c = r.cam;
    const a = (sx - c.cx) / c.f, b = (c.cy - sy) / c.f;
    const d = {
      x: c.F.x + a * c.R.x + b * c.U.x,
      y: c.F.y + a * c.R.y + b * c.U.y,
      z: c.F.z + b * c.U.z,
    };
    if (d.z >= -1e-3) return null;
    const t = -c.z / d.z;
    return { x: c.x + d.x * t, y: c.y + d.y * t };
  }

  // World polygons, clipped against the near plane and added to the current
  // path (to fill many shapes in one go). The court's lines alone are a few
  // hundred of these a frame, so the corners go through fixed scratch arrays
  // rather than new objects.
  const polyX = [], polyY = [], polyZ = [], outX = [], outY = [];
  function camPoint(c, i, x, y, z) {
    const dx = x - c.x, dy = y - c.y, dz = z - c.z;
    polyX[i] = dx * c.R.x + dy * c.R.y;
    polyY[i] = dx * c.U.x + dy * c.U.y + dz * c.U.z;
    polyZ[i] = dx * c.F.x + dy * c.F.y + dz * c.F.z;
  }
  // clip the n scratch corners against the near plane and add them to the
  // path; false when nothing of it is on the screen (then nothing is added).
  // (Filling joins a shape's ends by itself. `shut` draws the line back to its
  // start, to stroke it: closePath() gets slower in Chrome as the path grows.)
  function clipToPath(ctx, c, n, shut) {
    let m = 0;
    for (let i = 0; i < n; i++) {
      const k = i + 1 === n ? 0 : i + 1;
      const az = polyZ[i], bz = polyZ[k];
      const ain = az >= NEAR, bin = bz >= NEAR;
      if (ain) { const s = c.f / az; outX[m] = c.cx + polyX[i] * s; outY[m++] = c.cy - polyY[i] * s; }
      if (ain !== bin) {
        const t = (NEAR - az) / (bz - az), s = c.f / NEAR;
        outX[m] = c.cx + (polyX[i] + (polyX[k] - polyX[i]) * t) * s;
        outY[m++] = c.cy - (polyY[i] + (polyY[k] - polyY[i]) * t) * s;
      }
    }
    if (m < 3) return false;
    let l = 0, rt = 0, t = 0, b = 0;
    for (let i = 0; i < m; i++) { if (outX[i] < -8) l++; else if (outX[i] > c.W + 8) rt++; if (outY[i] < -8) t++; else if (outY[i] > c.H + 8) b++; }
    if (l === m || rt === m || t === m || b === m) return false;
    ctx.moveTo(outX[0], outY[0]);
    for (let i = 1; i < m; i++) ctx.lineTo(outX[i], outY[i]);
    if (shut) ctx.lineTo(outX[0], outY[0]);
    return true;
  }
  // The same for a whole shape, its corners given as x, y, z, x, y, z...
  // (hundreds a frame, nearly all in front of the camera, so those take the
  // short way). tiny: left out if the box round it is under that many square pixels
  function addShape(ctx, r, a, shut, tiny) {
    const c = r.cam, { R, U, F } = c, n = a.length;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, m = 0;
    for (let j = 0; j < n; j += 3) {
      const dx = a[j] - c.x, dy = a[j + 1] - c.y, dz = a[j + 2] - c.z, z = dx * F.x + dy * F.y + dz * F.z;
      if (z < NEAR) {
        for (let i = 0, k = 0; k < n; i++, k += 3) camPoint(c, i, a[k], a[k + 1], a[k + 2]);
        return clipToPath(ctx, c, n / 3, shut);
      }
      const s = c.f / z, x = c.cx + (dx * R.x + dy * R.y) * s, y = c.cy - (dx * U.x + dy * U.y + dz * U.z) * s;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      outX[m] = x; outY[m++] = y;
    }
    if (x1 < -8 || x0 > c.W + 8 || y1 < -8 || y0 > c.H + 8 || (tiny && (x1 - x0) * (y1 - y0) < tiny)) return false;
    ctx.moveTo(outX[0], outY[0]);
    for (let i = 1; i < m; i++) ctx.lineTo(outX[i], outY[i]);
    if (shut) ctx.lineTo(outX[0], outY[0]);
    return true;
  }
  // a four-cornered patch of ground, corners given as plain numbers
  function addGroundQuad(ctx, r, x0, y0, x1, y1, x2, y2, x3, y3) {
    const c = r.cam;
    camPoint(c, 0, x0, y0, 0); camPoint(c, 1, x1, y1, 0); camPoint(c, 2, x2, y2, 0); camPoint(c, 3, x3, y3, 0);
    return clipToPath(ctx, c, 4);
  }

  // Clipped world line segment; returns screen endpoints or null.
  function segment(r, a, b) {
    const c = r.cam;
    let p = toCam(c, a[0], a[1], a[2] || 0), q = toCam(c, b[0], b[1], b[2] || 0);
    if (p.z < NEAR && q.z < NEAR) return null;
    if (p.z < NEAR || q.z < NEAR) {
      const t = (NEAR - p.z) / (q.z - p.z);
      const m = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: NEAR };
      if (p.z < NEAR) p = m; else q = m;
    }
    return [fromCamToScreen(c, p), fromCamToScreen(c, q)];
  }

  function strokeSeg(ctx, r, a, b) {
    const s = segment(r, a, b);
    if (!s) return;
    ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y); ctx.lineTo(s[1].x, s[1].y); ctx.stroke();
  }

  // An ellipse lying flat on the ground, foreshortened by the viewing angle.
  function groundEllipse(ctx, r, x, y, rad) {
    const p = proj(r, x, y, 0);
    if (p.behind) return null;
    const c = r.cam;
    const dist = Math.hypot(x - c.x, y - c.y, c.z);
    const squash = Math.max(0.12, c.z / dist);
    const s = c.f / dist;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, rad * s, rad * s * squash, 0, 0, Math.PI * 2);
    return p;
  }

  // ---------------- camera control ----------------
  function updateCamera(r, g, human, dt) {
    const c = r.cam;
    // the effects below move the camera for this frame only: put back where
    // the view itself left it, so its own smoothing never sees them
    if (c.base) { Object.assign(c, c.base); c.base = null; }
    if (r.view === 'first') updateEye(r, g, human, dt);
    else updateChase(r, g, human, dt);
    cameraFx(r, g, dt);
  }

  // Chase view. Every part of the framing rides on a critically damped
  // spring (no lag then lurch when the target jumps, as at a hit), leads a
  // little where the player is running, and steps in closer and lower for
  // the serve, easing back out to the rally framing once the ball is struck.
  function updateChase(r, g, human, dt) {
    const c = r.cam;
    const p = g.players[human];
    const b = g.ball;
    const fwd = p.fwd;
    const serve = g.phase === 'preServe' || g.phase === 'toss' ? 1 : 0;
    // where the player is heading, a moment from now
    const lead = p.moving ? Math.min(1.5, (p.v || 0) * CAM.lead) : 0;
    const px = p.x + (p.dirX || 0) * lead, py = p.y + (p.dirY || 0) * lead;
    // follow the player across the court, staying behind them
    const tx = px * CAM.follow, ty = py - fwd * CAM.back;
    // look ahead down the court, turning towards the ball
    const bx = b.active ? b.pos.x : 0;
    const lx = CT.clamp(px * 0.35 + bx * CAM.ballPull, -6, 6);
    const ly = py + fwd * CAM.lookAhead;
    const t = { x: tx, y: ty + fwd * CAM.serveIn * serve, z: CAM.height - CAM.serveDown * serve, lx, ly, lz: 0 };
    const s = c.spring || (c.spring = {});
    if (!c.ready) { for (const k in t) { c[k] = t[k]; s[k] = 0; } }
    const w = serve ? CAM.serveSpring : CAM.spring, step = Math.min(dt, 0.05);
    for (const k in t) {
      s[k] = (s[k] || 0) + (w * w * (t[k] - c[k]) - 2 * w * (s[k] || 0)) * step;
      c[k] += s[k] * step;
    }
    c.ready = true;
    setBasis(c);
  }

  // ---------------- camera effects ----------------
  // A fast winner the other player can't reach cuts to a camera riding
  // behind the ball. Not with the phone's reduce-motion setting.
  // (back / up: metres behind and above the ball; ahead: how far down its
  // path it looks, turned opp of the way towards the other player so they
  // stay in the picture; drag: how quickly it comes to a stop after the
  // bounce, rising to afterZ; `after` seconds past the bounce it eases back)
  const BALLCAM = { back: 2.4, up: 0.65, minZ: 1.25, ahead: 9, inSecs: 0.32, outSecs: 0.6, after: 0.35, drag: 16, afterZ: 2.0, opp: 0.3, turn: 7 };

  // After each hit: how fast the ball left the racket, for its trail.
  function impact(r, d) {
    const fx = r.fx || (r.fx = {});
    fx.heat = { pow: CT.clamp(((d.kmh || 80) - 55) / 100, 0, 1) };
  }
  function ballCam(r, on) {
    const fx = r.fx || (r.fx = {});
    if (!on) { fx.hero = null; return; }
    if (CALM) return;
    fx.hero = { w: 0, out: false, hitT: null, over: 0 };
  }

  function cameraFx(r, g, dt) {
    const fx = r.fx;
    if (!fx) return;
    const c = r.cam;
    if (fx.heat && !g.ball.active) fx.heat = null;
    let moved = false;
    const base = { x: c.x, y: c.y, z: c.z, lx: c.lx, ly: c.ly, lz: c.lz };
    const h = fx.hero;
    if (h) {
      const b = g.ball;
      if (h.hitT === null) h.hitT = g.lastHitT;
      // a new point cuts straight back; the ball coming back after all, or
      // the point being over a moment, eases back to the usual view
      if (g.phase === 'preServe' || g.phase === 'toss' || !b.active) { fx.hero = null; }
      else {
        if (g.lastHitT !== h.hitT) h.out = true;
        if (b.bounces > 0 || g.phase !== 'rally') { h.over += dt; if (h.over > BALLCAM.after) h.out = true; }
        h.w = CT.clamp(h.w + (h.out ? -dt / BALLCAM.outSecs : dt / BALLCAM.inSecs), 0, 1);
        if (h.out && h.w <= 0) fx.hero = null;
        else {
          const hv = Math.hypot(b.vel.x, b.vel.y);
          if (!h.cam) {
            const dx = hv > 1 ? b.vel.x / hv : 0, dy = hv > 1 ? b.vel.y / hv : 1;
            h.dir = { x: dx, y: dy };
            h.cam = { x: b.pos.x - dx * BALLCAM.back, y: b.pos.y - dy * BALLCAM.back, z: Math.max(BALLCAM.minZ, b.pos.z + BALLCAM.up) };
            h.look = { x: b.pos.x + dx * BALLCAM.ahead, y: b.pos.y + dy * BALLCAM.ahead, z: 0.4 };
            h.vel = { x: 0, y: 0 };
          }
          const step = Math.min(dt, 0.05);
          if (b.bounces === 0 && g.phase === 'rally') {
            // riding behind the ball, looking down its path
            if (hv > 1) {
              const k = 1 - Math.exp(-step * BALLCAM.turn);
              h.dir.x += (b.vel.x / hv - h.dir.x) * k; h.dir.y += (b.vel.y / hv - h.dir.y) * k;
              const n = Math.hypot(h.dir.x, h.dir.y) || 1; h.dir.x /= n; h.dir.y /= n;
            }
            const nx = b.pos.x - h.dir.x * BALLCAM.back, ny = b.pos.y - h.dir.y * BALLCAM.back;
            h.vel = { x: (nx - h.cam.x) / Math.max(step, 1e-3), y: (ny - h.cam.y) / Math.max(step, 1e-3) };
            h.cam.x = nx; h.cam.y = ny;
            h.cam.z += (Math.max(BALLCAM.minZ, b.pos.z + BALLCAM.up) - h.cam.z) * (1 - Math.exp(-step * 10));
            const o = g.players[1 - (r.human || 0)];
            const ax = b.pos.x + h.dir.x * BALLCAM.ahead + (o.x - b.pos.x - h.dir.x * BALLCAM.ahead) * BALLCAM.opp;
            const ay = b.pos.y + h.dir.y * BALLCAM.ahead + (o.y - b.pos.y - h.dir.y * BALLCAM.ahead) * BALLCAM.opp;
            const k = 1 - Math.exp(-step * 12);
            h.look.x += (ax - h.look.x) * k; h.look.y += (ay - h.look.y) * k; h.look.z += (0.4 - h.look.z) * k;
          } else {
            // past the bounce: the camera coasts to a stop and watches the
            // ball race away past the other player
            const dk = Math.exp(-step * BALLCAM.drag);
            h.vel.x *= dk; h.vel.y *= dk;
            h.cam.x += h.vel.x * step; h.cam.y += h.vel.y * step;
            h.cam.z += (BALLCAM.afterZ - h.cam.z) * (1 - Math.exp(-step * 3));
            const k = 1 - Math.exp(-step * 6);
            const o = g.players[1 - (r.human || 0)];
            const ax = b.pos.x + (o.x - b.pos.x) * BALLCAM.opp, ay = b.pos.y + (o.y - b.pos.y) * BALLCAM.opp;
            h.look.x += (ax - h.look.x) * k; h.look.y += (ay - h.look.y) * k; h.look.z += (Math.max(0.2, b.pos.z) - h.look.z) * k;
          }
          const e = h.w * h.w * (3 - 2 * h.w);
          c.x += (h.cam.x - c.x) * e; c.y += (h.cam.y - c.y) * e; c.z += (h.cam.z - c.z) * e;
          c.lx += (h.look.x - c.lx) * e; c.ly += (h.look.y - c.ly) * e; c.lz += (h.look.z - c.lz) * e;
          moved = true;
        }
      }
    }
    if (moved) { c.base = base; setBasis(c); }
  }
  // the ball cam is on (most of the way): draw the scene as the chase
  // view would, with no aiming guides or first-person racket
  function ballCamOn(r) { return !!(r.fx && r.fx.hero && r.fx.hero.w > 0.35); }

  // First person: the eyes ride with the player and the head follows the
  // ball. Yaw and pitch run on critically damped springs, so a change of
  // target (a hit, the toss, the ball going past) turns the head smoothly.
  function updateEye(r, g, human, dt) {
    const c = r.cam;
    const p = g.players[human];
    const b = g.ball;
    const fwd = p.fwd;
    const serving = (g.phase === 'preServe' || g.phase === 'toss') && g.server === human;
    const tossing = g.phase === 'toss' && g.server === human;
    const tx = p.x, ty = p.y - fwd * (serving ? EYE.serveBack : EYE.back);
    const kp = c.ready ? 1 - Math.exp(-dt * EYE.follow) : 1;
    c.x += (tx - c.x) * kp; c.y += (ty - c.y) * kp; c.z = EYE.height;

    const ahead = fwd > 0 ? 0 : Math.PI;   // yaw straight down the court
    const courtPitch = Math.atan2(EYE.lookZ - EYE.height, EYE.lookAhead);
    let yaw = ahead, pitch = courtPitch;
    if (b.active) {
      const dx = b.pos.x - c.x, dy = b.pos.y - c.y;
      const h = Math.max(2, Math.hypot(dx, dy));
      const ballPitch = Math.atan2(b.pos.z - c.z, h);
      yaw = Math.atan2(dx, dy);
      const past = !serving && b.lastHitter !== human && fwd * (b.pos.y - p.y) < EYE.pastFrom;
      if (tossing) pitch = ballPitch;
      else {
        // follow the ball's height only part way, so bounces don't bob the view
        pitch = courtPitch + (ballPitch - courtPitch) * EYE.ballPitch;
        if (!past) {
          // A ball dropping onto you from above, to smash: keep facing down
          // the court instead of swinging round to it as it comes in beside
          // your head, so the screen's straight up is straight down the
          // court while you swipe (its ring stays on screen at the edge).
          const high = CT.clamp((b.pos.z - EYE.smashFrom) / 0.6, 0, 1);
          const close = CT.clamp((EYE.smashNear - fwd * (b.pos.y - p.y)) / 2, 0, 1);
          const turn = 1 - high * close * (b.lastHitter !== human ? 1 : 0);
          yaw = ahead + CT.clamp(angleDiff(yaw, ahead), -EYE.maxTurn, EYE.maxTurn) * turn;
          pitch = Math.max(EYE.minPitch, pitch);
        }
      }
    }
    pitch = CT.clamp(pitch, -0.7, 0.9);
    if (!c.ready) { c.eyeYaw = yaw; c.eyePitch = pitch; c.yawV = 0; c.pitchV = 0; }
    const w = tossing ? EYE.tossTurn : EYE.turn;
    const step = Math.min(dt, 0.05);
    c.yawV += (w * w * angleDiff(yaw, c.eyeYaw) - 2 * w * c.yawV) * step;
    c.yawV = CT.clamp(c.yawV, -EYE.maxSpin, EYE.maxSpin);   // even a full turn stays easy to follow
    c.eyeYaw += c.yawV * step;
    c.pitchV += (w * w * (pitch - c.eyePitch) - 2 * w * c.pitchV) * step;
    c.eyePitch += c.pitchV * step;
    c.lx = c.x + Math.sin(c.eyeYaw) * Math.cos(c.eyePitch) * 10;
    c.ly = c.y + Math.cos(c.eyeYaw) * Math.cos(c.eyePitch) * 10;
    c.lz = c.z + Math.sin(c.eyePitch) * 10;
    c.ready = true;
    setBasis(c);
  }

  // a - b wrapped to (-PI, PI]: the short way round
  function angleDiff(a, b) {
    const d = a - b;
    return d - Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
  }

  function setView(r, view) {
    r.view = view === 'first' ? 'first' : 'chase';
    r.cam.ready = false;   // cut straight to the new view
  }

  function resize(r, W, H, top, bottom, hudBottom) {
    r.hudBottom = hudBottom || 0;
    r.args = [W, H, top, bottom, hudBottom];
    // Max draws every screen pixel (up to 3 per CSS pixel); the others draw
    // fewer and let the browser stretch the picture, which softens the edges
    r.dpr = Math.min(r.max && r.quality === 2 ? 3 : DPR_CAP[r.quality], window.devicePixelRatio || 1);
    r.glow = {};
    r.W = W; r.H = H; r.top = top; r.bottom = bottom;
    r.canvas.width = Math.round(W * r.dpr); r.canvas.height = Math.round(H * r.dpr);
    r.canvas.style.width = W + 'px'; r.canvas.style.height = H + 'px';
    const c = r.cam;
    // wide enough to see the far court on a narrow phone, not fisheye on a laptop
    c.f = Math.min((W / 2) / Math.tan((21 * Math.PI) / 180), (H / 2) / Math.tan((30 * Math.PI) / 180));
    c.cx = W / 2;
    c.cy = top + (H - top - bottom) * 0.5;
    c.ready = false;
    c.W = W; c.H = H;
    CT.scene2d.buildSky(r);
    if (r.pen) sizePen(r);
    if (r.three && r.three.ready) {
      r.three.resize(r);
      r.ov.width = r.canvas.width; r.ov.height = r.canvas.height;
      r.ov.style.width = W + 'px'; r.ov.style.height = H + 'px';
    }
  }

  // phones with few cores or little memory start one level down
  const AUTO_START = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 3 ? 1 : 2;

  // Pick the graphics level (0 smooth, 1 balanced, 2 sharp, 'max') or 'auto'.
  // Max is Sharp drawn at the screen's full resolution (crisp, anti-aliased
  // edges, about 3x the pixels on a 2.6x phone); Auto never picks it. (The 3D
  // themes have their own shares of the screen's pixels: render3d.js LEVELS.)
  // Auto works its level out before play (autoBegin, watchFrameRate).
  // Call resizeRenderer after.
  function setQuality(r, level) {
    r.auto = level === 'auto';
    r.max = level === 'max';
    r.calib = null; r.want = null;
    if (r.auto) { autoBegin(r); return; }
    const q = r.max ? 2 : level;
    r.quality = q;
    r.frames.length = 0; r.tried = []; r.trial = null;
  }

  // Auto graphics used to find its level by stepping down in the middle of
  // play, and every step was a visible stutter (Rahul, 2026-11-30). Now it
  // tests before play: in the 3D themes the rooftop's loading sky stays up
  // for a second or three once everything has loaded, while the finished
  // view is drawn under it at each level in turn; the flat theme tests the
  // same way behind the menu. The level it settles on is remembered for
  // this look and screen (ct.autoGfx) for AUTO_DAYS, so later loads start
  // at it and skip the test. After that it only steps down when play runs
  // clearly slow for a few seconds, and in a match only between points.
  // ?gfxtest ignores the remembered level.
  const AUTO_KEY = 'ct.autoGfx', AUTO_DAYS = 14;
  const AUTO_RETEST = /[?&]gfxtest\b/.test(location.search);
  // Auto's steps, best look first: [graphics level, the lamps' real shadows].
  // The level brings its own detail with it: the 3D players and cars are the
  // light models at 0 and 1 (render3d.js isLight). Shadows go before the
  // glow does (Rahul, 2026-12-24: Auto takes care of both).
  const STEPS_3D = [[2, true], [1, true], [1, false], [0, false]], STEPS = [[2, true], [1, true], [0, true]];
  const autoSteps = (r) => (r.want3d && r.chars3d ? STEPS_3D : STEPS);
  function autoSlot(r) {
    const s = window.screen || {}, a = s.width || 0, b = s.height || 0;
    // (3D models cost more than the flat cards, so each look is tested apart;
    // +share: since the 3D levels draw a share of the screen's own pixels;
    // flat2: since the flat court was redrawn, 1.16.0)
    return `${r.want3d ? (r.wet ? 'rain' : '3d') + (r.chars3d ? '+3ds' : '') + '+share' : 'flat3'} ${Math.min(a, b)}x${Math.max(a, b)}@${window.devicePixelRatio || 1}`;
  }
  // the remembered step, or -1
  function autoSaved(r) {
    if (AUTO_RETEST) return -1;
    try {
      const v = (JSON.parse(localStorage.getItem(AUTO_KEY)) || {})[autoSlot(r)];
      if (v && Date.now() - v.at < AUTO_DAYS * 864e5) return autoSteps(r).findIndex(([q, s]) => q === v.q && (s === v.s || v.s == null));
    } catch (e) { /* storage is optional */ }
    return -1;
  }
  function autoSave(r, i = r.step) {
    try {
      const all = JSON.parse(localStorage.getItem(AUTO_KEY)) || {}, [q, s] = autoSteps(r)[i];
      all[autoSlot(r)] = { q, s, at: Date.now() };
      localStorage.setItem(AUTO_KEY, JSON.stringify(all));
    } catch (e) { /* storage is optional */ }
  }
  // (Re)start Auto for the look now chosen: the remembered step, or a test
  // starting from AUTO_START.
  function autoBegin(r) {
    const saved = autoSaved(r);
    r.step = saved >= 0 ? saved : autoSteps(r).findIndex(([q]) => q === AUTO_START);
    [r.quality, r.lampShadows] = autoSteps(r)[r.step];
    r.frames.length = 0; r.tried = []; r.trial = null; r.want = null;
    r.autoSlot = autoSlot(r);
    r.calib = saved >= 0 ? null : { skip: CAL_SKIP, log: [], t0: 0, from0: 0, w0: 0, n: 0, held: 0 };
    if (r.onAuto) r.onAuto();
  }

  // Theme: 'cyberpunk' is the flat neon view drawn here; 'concrete' is the
  // 3D rooftop (js/render3d.js); 'rain' is that rooftop wet, with puddles
  // and falling rain. Graphics levels apply to all of them.
  function setTheme(r, theme) {
    r.want3d = theme === 'concrete' || theme === 'rain';
    r.wet = theme === 'rain';
    // each look has its own Auto level (the 3D ones cost far more to draw)
    if (r.auto && r.autoSlot !== autoSlot(r)) {
      const was = r.quality;
      autoBegin(r);
      if (r.quality !== was && r.args) resize(r, ...r.args);
    }
    if (r.want3d) load3d(r);
  }

  // Rain 3D's storm, driven by the play (Rahul, 2026-11-24). A match starts
  // under clear stars; each winner or ace adds cloud and brings a lightning
  // strike just after the point, and every point lets a little cloud drift
  // away, so a run of errors clears the sky again. The rain holds off until
  // the first strike. `near` (0-1): how
  // emphatic the shot was, so how close the strike. Returns the strike's
  // distance in metres (for the thunder's delay), or 0. `atHit`: the strike
  // comes with the racket's hit, flash and crack together, as if the shot
  // set it off (Rahul: the ball cam's winner causes the thunder).
  function stormEvent(r, kind, near, atHit) {
    const s = r.storm || (r.storm = { clouds: 0, cover: 0, strikes: [], n: 0, rain: 1, pour: 1 });
    // ('reset': a new match; near is 1 when it rains from the start, as behind the menu)
    if (kind === 'reset') { s.clouds = 0; s.cover = 0; s.strikes.length = 0; s.rain = s.pour = near ? 1 : 0; s.rainFrom = 0; return 0; }
    s.clouds = Math.max(0, s.clouds - 0.08);
    if (kind !== 'strike') return 0;
    s.clouds = Math.min(1, s.clouds + 0.3);
    const dist = 700 - 550 * Math.max(0, Math.min(1, near));
    // the first winner brings the rain, once its thunder has rolled in
    // (render3d.js starts it at rainFrom; main.js the rain's sound)
    const lag = atHit ? 0 : 0.12, sound = atHit ? 0 : dist / 343;
    if (!s.rain && !s.rainFrom) s.rainFrom = performance.now() / 1000 + lag + sound + 1.5;
    s.strikes.push({ at: performance.now() / 1000 + lag, dist, n: s.n++ });
    return dist;
  }

  // Settings' Ball: 'neon' (glowing, with a bright tail) or 'real' (felt, a seam, no glow)
  function setBall(r, look) { r.realBall = look === 'real'; BALL_LOOK.neon = !r.realBall; }

  // The 3D view is a separate module (and three.js), fetched the first time
  // it's picked. Until it's ready, or if the phone has no WebGL, the flat
  // view carries on. (Once the code is in, render3d.js has its own limit on
  // waiting for the pictures: LOAD_WAIT.)
  const CODE_WAIT = 8000;   // ms: longer than this, and play starts on the flat court (r.late)
  function load3d(r) {
    if (r.three || r.threeFailed) return;
    r.three = { ready: false };
    const timer = setTimeout(() => { r.late = true; }, CODE_WAIT);
    import(new URL('js/render3d.js', document.baseURI).href)
      .then((m) => (r.late ? new Promise((go) => { r.lateGo = () => go(m); }) : m))
      .then((m) => {
        clearTimeout(timer);
        r.late = false;
        r.three = m.create3d(r, CT.R2D);
        // the 3D picture and the clear canvas for the guides sit over the
        // flat one, and let touches through to it
        r.ov = document.createElement('canvas');
        for (const cv of [r.three.canvas, r.ov]) {
          Object.assign(cv.style, { position: 'fixed', left: '0', top: '0', pointerEvents: 'none', display: 'none' });
        }
        r.canvas.after(r.three.canvas, r.ov);
        if (r.args) resize(r, ...r.args);
      })
      .catch((e) => { console.warn('3D view unavailable', e); clearTimeout(timer); r.three = null; r.threeFailed = true; });
  }

  // What is seen: '3d' (the 3D view, with the guides over it), 'pen' (the flat
  // court as the graphics chip draws it) or '' (this canvas)
  function show(r, what) {
    if (r.shown === what) return;
    r.shown = what; r.shown3d = what === '3d';
    if (r.ov) r.three.canvas.style.display = r.ov.style.display = r.shown3d ? 'block' : 'none';
    if (r.pen) r.pen.canvas.style.display = what === 'pen' ? 'block' : 'none';
    // this canvas still takes the touches, but hidden under another it
    // needn't be blended into every frame (fully clear layers are skipped)
    r.canvas.style.opacity = what ? '0' : '';
  }

  // The flat court goes to the graphics chip in one batch (pen.js) on a canvas
  // over this one, or null: a phone that can't draws it on this one.
  // ?canvas: always on this one; ?pen: in one batch even without a graphics chip
  const PEN = (/[?&](canvas|pen)\b/.exec(location.search) || [])[1];
  function flatPen(r) {
    if (r.pen === undefined) {
      r.pen = (PEN !== 'canvas' && CT.createPen && CT.createPen(PEN === 'pen')) || null;
      if (r.pen) {
        Object.assign(r.pen.canvas.style, { position: 'fixed', left: '0', top: '0', pointerEvents: 'none', display: 'none' });
        r.canvas.after(r.pen.canvas);
        sizePen(r);
      }
    }
    return r.pen && !r.pen.lost ? r.pen : null;
  }
  function sizePen(r) {
    const { canvas } = r.pen;
    canvas.width = r.canvas.width; canvas.height = r.canvas.height;
    canvas.style.width = r.W + 'px'; canvas.style.height = r.H + 'px';
  }

  // Quality levels, highest first. A phone that can't keep up steps down:
  // fewer pixels, no lamp pools, no glow blur on the players.
  const DPR_CAP = [1, 1.25, 1.5];

  // Auto graphics' test (r.calib, before play; see autoBegin): skip
  // CAL_SKIP frames after each change (shaders and buffers being built),
  // then time CAL_N. Slower than CAL_SLOW (~45 fps) steps a level down and
  // times again (two steps if it's twice too slow). If a step down didn't
  // speed things up at all, the lowest is timed next: when even that is no
  // faster, the screen itself is what's slow (an iPhone in Low Power Mode
  // shows 30 frames a second). When nothing is fast enough, the best look
  // that runs as well as the fastest (within CAL_SAME) stays. A test that
  // can't finish in CAL_MAX seconds keeps what it has, without remembering
  // it. A step that changes models waits for them to load, CAL_HOLD at most.
  //
  // (Frame times, not drawing times, decide: Chrome on Android just records
  // our drawing calls, and its GPU does the real drawing afterwards, so a
  // struggling phone there looks quick if you only time the calls.)
  const CAL_SKIP = 20, CAL_N = 40, CAL_SLOW = 0.022, CAL_SAME = 1.07, CAL_MAX = 8, CAL_HOLD = 4;
  // After the test, frames are averaged over WATCH_N (3 s): slower than ~22
  // fps, or ~33 fps while drawing takes most of a frame, steps down for
  // good; slower than ~36 fps gets a trial step down, and another, until the
  // frame rate rises; if none helps the look comes back. In a match each
  // step waits for the point to end.
  const WATCH_N = 180;

  function autoStep(r, i) {
    const was = r.quality;
    r.step = i;
    [r.quality, r.lampShadows] = autoSteps(r)[i];
    r.frames.length = 0;
    if (r.quality !== was && r.args) resize(r, ...r.args);   // (shadows alone need no new canvases)
    if (r.onAuto) r.onAuto();
  }

  function autoSettle(r) {
    r.calib = null;
    autoSave(r);
  }

  function watchFrameRate(r, dt, work, g) {
    if (!r.auto || !dt) return;
    const c = r.calib;
    if (c) {
      // the 3D view times only once it has all loaded (until then the plain
      // loading sky is what's drawn)
      if (r.want3d && !r.threeFailed && !(r.three && r.three.ready && r.three.loaded())) return;
      if (document.hidden) return;
      const now = performance.now() / 1000;
      // a frame over a second long is the browser building shaders or
      // buffers, not drawing: it doesn't count, nor towards CAL_MAX
      const long = c.last ? now - c.last : 0;
      c.last = now;
      if (!c.t0) { c.t0 = now; return; }
      if (long > 1) { c.t0 += long; if (c.skip < 0) { c.w0 = now; c.n = 0; } return; }
      if (r.want3d && r.three && r.three.settled && c.held < CAL_HOLD && !r.three.settled(r)) { c.held += long; c.t0 += long; c.skip = CAL_SKIP; c.from0 = 0; return; }
      if (now - c.t0 > CAL_MAX) { r.calib = null; return; }
      // Frames are timed by the clock between their ends (not the capped dt),
      // and skipping and timing stop early after 0.4 s and 1 s, so a very
      // slow phone, a few frames a second, still gets through every level.
      if (!c.from0) c.from0 = now;
      if (c.skip > 0 && now - c.from0 < 0.4) { c.skip--; return; }
      if (c.skip >= 0) { c.skip = -1; c.w0 = now; c.n = 0; return; }   // the timing starts at the end of this frame
      c.n++;
      if (c.n < CAL_N && !(c.n >= 2 && now - c.w0 > 1)) return;
      const gap = (now - c.w0) / c.n, last = autoSteps(r).length - 1, prev = c.log[c.log.length - 1];
      c.log.push({ i: r.step, gap });
      if (gap > CAL_SLOW && r.step < last) {
        c.skip = CAL_SKIP; c.from0 = 0; c.held = 0;
        autoStep(r, prev && gap > prev.gap * 0.97 ? last : Math.min(last, r.step + (gap > CAL_SLOW * 2 ? 2 : 1)));
        return;
      }
      const best = Math.min(...c.log.map((t) => t.gap)), keep = gap > CAL_SLOW ? c.log.find((t) => t.gap <= best * CAL_SAME).i : r.step;
      if (keep !== r.step) autoStep(r, keep);
      autoSettle(r);
      return;
    }
    if (dt >= 0.1) return;   // skip pauses and tab switches
    // a step waits for the point to end in a match (not the menu's rally)
    const rally = g && g.phase === 'rally' && g.control && g.control.some((k) => k !== 'cpu');
    if (r.want != null) {
      if (rally) return;
      autoStep(r, r.want);
      r.want = null;
      return;
    }
    const last = autoSteps(r).length - 1;
    if (r.step === last && !r.trial) return;
    r.frames.push([dt, work]);
    if (r.frames.length < WATCH_N) return;
    const avg = (i) => r.frames.reduce((a, f) => a + f[i], 0) / r.frames.length;
    const gap = avg(0), busy = avg(1);
    r.frames.length = 0;
    const go = (i) => { if (rally) r.want = i; else autoStep(r, i); };
    const t = r.trial;
    if (t) {
      // it helped: keep the lighter look
      if (gap < t.gap * 0.85 || (gap < 0.028 && gap < t.gap * 0.95)) { r.trial = null; autoSave(r); return; }
      if (r.step < last) { go(r.step + 1); return; }
      r.trial = null;
      r.tried.push(t.from);
      go(t.from);
      return;
    }
    if ((gap > 0.03 && busy > 0.012) || gap > 0.045) { go(r.step + 1); autoSave(r, r.want != null ? r.want : r.step); return; }
    if (gap > 0.028 && !r.tried.includes(r.step)) {
      r.trial = { from: r.step, gap };
      go(r.step + 1);
    }
  }

  // A soft radial glow, rendered once per colour and size.
  function glowSprite(r, col, a) {
    const key = col + a;
    if (r.glow[key]) return r.glow[key];
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const ctx = cv.getContext('2d');
    const gr = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, hexA(col, a));
    gr.addColorStop(0.4, hexA(col, a * 0.45));
    gr.addColorStop(1, hexA(col, 0));
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 64, 64);
    return (r.glow[key] = cv);
  }

  // deterministic hash for scenery (not gameplay)
  function hash(n) { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); }

  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  // ---------------- sky billboard ----------------
  // A neon sign over the skyline just left of the far player (whichever end
  // you play from), turned in towards the court, so it sits in the open sky
  // on a phone held upright.
  // It shows a photo and the player's tag, and flashes a word when something
  // happens (CT.showBillboard).
  const BOARD = { x: -6, y: 40, z: 5.5, w: 17, h: 5.2, turn: 0.4, tag: 'HHORNS' };   // turn: radians, far end to the right
  const BOARD_TEX = { w: 520, h: 168 };

  // Between words the sign shows a photo that slowly slides up and down.
  const BOARD_PHOTO = new Image();
  BOARD_PHOTO.src = 'img/billboard.jpg';

  // Ads: the pictures in the ads/ folder take turns with the photo on the
  // idle sign, AD_SECS each. ads/list.json names them; the deploy writes it
  // from the folder (tools/ads-list.js), so adding or deleting a picture is
  // all it takes. No list, or an empty one, leaves the sign as it was.
  const AD_SECS = 8;
  const BOARD_ADS = [];   // the pictures that have loaded, in the list's order
  function loadAds() {
    if (typeof fetch !== 'function') return;
    fetch('ads/list.json', { cache: 'no-cache' })
      .then((res) => (res.ok ? res.json() : { ads: [] }))
      .then((list) => {
        const files = (list && Array.isArray(list.ads) ? list.ads : []).filter((f) => typeof f === 'string');
        const slots = files.map(() => null);
        files.forEach((f, i) => {
          const img = new Image();
          img.onload = () => { slots[i] = img; BOARD_ADS.length = 0; for (const a of slots) if (a) BOARD_ADS.push(a); };
          img.src = 'ads/' + encodeURIComponent(f);
        });
      })
      .catch(() => { /* no ads */ });
  }
  loadAds();

  // the ad on the idle sign now, with when its turn began, or null for the
  // photo's turn
  function adTurn(now) {
    const n = BOARD_ADS.length;
    if (!n) return null;
    const turn = Math.floor(now / AD_SECS), slot = turn % (n + 1);
    return { ad: slot ? BOARD_ADS[slot - 1] : null, from: turn * AD_SECS };
  }

  // In an online match the sign shows the other player instead: their name
  // and 96×96 picture (CT.showOpponent), or just the name with no picture.
  // what the sign says now: the latest word until it expires, else the
  // photo (or just the tag until the photo has loaded). Online, a slow
  // ping takes the tag's place, and a match paused for lag says so over
  // everything else.
  function boardText(r, now) {
    const b = r.board, p = r.ping, o = r.opponent;
    const img = o ? o.img : BOARD_PHOTO;
    const photo = !!img && img.complete && img.naturalWidth > 0 ? img : null;
    if (p && p.held) return { text: p.ms + ' MS', label: 'PAUSED', color: PAL.warn, from: p.from, photo };
    if (b && now < b.until) return b;
    // with the scoreboard off the score stands in for the tag, with a slow ping under it
    const s = r.score;
    if (s) return { score: true, text: s.text, label: s.label, server: s.server, stam: s.stam, stamKey: s.stamKey, ping: p, color: PAL.ball, from: Math.max(s.from, p ? p.from : 0, b ? b.until : 0) };
    if (p) return { text: p.ms + ' MS', label: p.direct ? 'DIRECT PING' : 'RELAY PING', color: p.red ? PAL.warn : p.slow ? '#e4ff4a' : '#25d9ff', from: Math.max(p.from, b ? b.until : 0), photo };
    const was = b ? b.until : 0, t = adTurn(now);
    if (t && t.ad) return { ad: t.ad, from: Math.max(t.from, was) };
    return { text: o ? o.name : BOARD.tag, color: '#25d9ff', from: Math.max(o ? o.from : 0, t ? t.from : 0, was), photo };
  }

  // an ad fills the sign inside its frame, cropped to fit (best at about
  // 1040 x 336, the sign's shape)
  function drawBoardAd(ctx, img) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h, m = 12;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(8,6,22,0.88)';
    ctx.fillRect(0, 0, W, H);
    const bw = W - 2 * m, bh = H - 2 * m, iw = img.naturalWidth, ih = img.naturalHeight;
    const k = Math.min(iw / bw, ih / bh), sw = bw * k, sh = bh * k;
    ctx.drawImage(img, (iw - sw) / 2, (ih - sh) / 2, sw, sh, m, m, bw, bh);
    ctx.strokeStyle = '#ff3fb4'; ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, W - 16, H - 16);
  }

  // 1 once the sign's fonts have loaded (signs drawn before then are
  // redrawn). They are asked for here rather than waited on: a browser only
  // fetches a web font once something on the page uses it, and
  // document.fonts.check() also says yes when it doesn't know the font at
  // all, so the sign could be drawn once in a plain system font and kept.
  let fontLoaded = 0;
  if (document.fonts && document.fonts.load) {
    Promise.all(['20px "Lilita One"', '900 20px Tektur', '700 20px Tektur', '600 20px "Chakra Petch"'].map((f) => document.fonts.load(f)))
      .then(() => { fontLoaded = 1; }, () => { fontLoaded = 1; });
  } else fontLoaded = 1;
  function fontReady() { return fontLoaded; }

  // the billboard's canvases live in ordinary memory, not on the graphics
  // chip, which a phone can wipe while another app has the screen (the 3D
  // view sends them to the chip as textures anyway)
  const KEEP = { willReadFrequently: true };

  // On the Cyberpunk court the sign is drawn like everything else there:
  // comic lettering in flat colour, ink round it, a side as if cut from a
  // board and a lighter top half, on a panel with rays behind the words.
  // (The 3D themes keep their lit LED letters.)
  const INK = '#0c0720';
  const blend = (a, b, k) => {
    const p = parseInt(a.slice(1), 16), q = parseInt(b.slice(1), 16);
    return '#' + [16, 8, 0].map((i) => Math.round(((p >> i) & 255) * (1 - k) + ((q >> i) & 255) * k).toString(16).padStart(2, '0')).join('');
  };
  // x, y: its middle. It gets smaller rather than wider than maxW (and a
  // little taller for its width, to fill the sign). Returns its width.
  function inkWord(ctx, text, x, y, size, color, maxW) {
    const font = (px) => { ctx.font = `${px}px "Lilita One", Tektur, sans-serif`; return ctx.measureText(text); };
    let m = font(size);
    const room = maxW - size * 0.2;   // (for the ink)
    let tall = 1;
    if (m.width > room) { tall = Math.min(1.2, m.width / room); size *= room / m.width; m = font(size); }
    // Lilita One's capitals and figures stand 0.71 of the size above the
    // line, with nothing below (the sign's words are all capitals). Fixed,
    // not measured: a phone's browser once gave the score wrong ink heights
    // for a whole session, and every point drew it too high, over the games.
    const up = size * 0.71, down = 0;
    const d = size * 0.07, by = (up - down) / 2 - d / 2;
    ctx.save();
    ctx.translate(x, y); ctx.scale(1, tall);
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
    ctx.strokeStyle = INK; ctx.lineWidth = Math.max(4, size * 0.15);
    ctx.strokeText(text, d * 0.7, by + d); ctx.strokeText(text, 0, by);
    ctx.fillStyle = blend(color, '#3a1070', 0.55);
    for (const k of [1, 0.66, 0.33]) ctx.fillText(text, d * 0.7 * k, by + d * k);
    ctx.fillStyle = color; ctx.fillText(text, 0, by);
    ctx.beginPath(); ctx.rect(-maxW, by - up - 4, maxW * 2, up * 0.5 + 4); ctx.clip();
    ctx.fillStyle = blend(color, '#ffffff', 0.55); ctx.fillText(text, 0, by);
    ctx.restore();
    return m.width;
  }
  // the panel, its rays spreading from cx
  function inkPanel(ctx, cx) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h, y = H / 2, R = W * 1.2;
    ctx.fillStyle = '#231550'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#2f1d66';
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, b = a + Math.PI / 16;
      ctx.moveTo(cx, y); ctx.lineTo(cx + Math.cos(a) * R, y + Math.sin(a) * R); ctx.lineTo(cx + Math.cos(b) * R, y + Math.sin(b) * R); ctx.closePath();
    }
    ctx.fill();
  }

  function boardTexture(r, text, color) {
    const t = r.boardTex || (r.boardTex = document.createElement('canvas'));
    // rebuilt once the display font has loaded
    // the 3D themes show a real LED sign: a black panel in a steel frame
    // (render3d draws the frame) and plain lit letters, no neon tube or halo
    const led = !!r.want3d;
    const key = text + color + fontReady() + led;
    if (t.key === key) return t;
    t.key = key;
    const W = BOARD_TEX.w, H = BOARD_TEX.h;
    t.width = W; t.height = H;
    const ctx = t.getContext('2d', KEEP);
    if (!led) {
      inkPanel(ctx, W / 2);
      inkWord(ctx, text, W / 2, H / 2, 142, color, W - 50);
      boardBorder(ctx);
      return t;
    }
    ctx.fillStyle = '#050506';
    ctx.fillRect(0, 0, W, H);
    let size = 104;
    ctx.font = `900 ${size}px Tektur, sans-serif`;
    const fit = (W - 70) / ctx.measureText(text).width;
    if (fit < 1) { size = Math.floor(size * fit); ctx.font = `900 ${size}px Tektur, sans-serif`; }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, W / 2, H / 2 + 4);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';   // hot core of the letters
    ctx.fillText(text, W / 2, H / 2 + 4);
    return t;
  }

  // the photo in a square on the left, sliding slowly between the top and
  // bottom of the picture, and the tag (or the ping, under its label)
  // beside it (in BOARD_TEX coordinates). Zen mode's score has the whole
  // sign, with no photo.
  // How far down the photo the square on the sign is, in whole pixels of
  // the sign (so it only needs redrawing when that changes). It eases at
  // each end.
  const PHOTO_IN = 12, PHOTO_SIDE = BOARD_TEX.h - 2 * PHOTO_IN;
  function photoStep(now, img) {
    if (!img) return 0;
    const sh = Math.min(img.naturalHeight, img.naturalWidth);
    return Math.round((0.5 - 0.5 * Math.cos(now * 0.5)) * (img.naturalHeight - sh) * PHOTO_SIDE / sh);
  }

  // The whole photo, as wide as it's shown. The flat sign hangs it over its
  // panel, so its slide paints nothing again.
  function photoStrip(r, img, step) {
    const nw = img.naturalWidth, nh = img.naturalHeight, c = r.photo || (r.photo = document.createElement('canvas'));
    if (c.img !== img) {
      c.img = img; c.key = (c.key || 0) + 1;
      c.width = PHOTO_SIDE; c.height = Math.round((nh * PHOTO_SIDE) / Math.min(nh, nw));
      const x = c.getContext('2d');
      // an old 32×32 player picture is blown up as crisp pixels; a 96×96 one is smoothed
      x.imageSmoothingEnabled = img === BOARD_PHOTO || nw >= 64; x.imageSmoothingQuality = 'high';
      x.drawImage(img, 0, 0, nw, nh, 0, 0, c.width, c.height);
    }
    c.at = Math.max(0, Math.min(c.height - PHOTO_SIDE, step));
    return c;
  }

  // slid: only the photo has moved since the sign was last painted
  function drawBoardPhoto(ctx, r, now, cur, slid) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h, m = PHOTO_IN, img = cur.photo;
    const picture = () => { const p = photoStrip(r, img, photoStep(now, img)); ctx.drawImage(p, 0, p.at, PHOTO_SIDE, PHOTO_SIDE, m, m, PHOTO_SIDE, PHOTO_SIDE); };
    if (slid) { picture(); return; }
    const led = !!r.want3d;   // (as boardTexture: a real LED sign in the 3D themes)
    ctx.clearRect(0, 0, W, H);
    const side = cur.score ? -m : PHOTO_SIDE;
    if (led) { ctx.fillStyle = '#050506'; ctx.fillRect(0, 0, W, H); } else inkPanel(ctx, (m + side + W) / 2);
    ctx.strokeStyle = led ? '#1c1d20' : '#ff3fb4'; ctx.lineWidth = 6;
    if (!led) ctx.strokeRect(8, 8, W - 16, H - 16);
    if (!cur.score) {
      if (led) picture();
      ctx.beginPath(); ctx.moveTo(m + side + 3, 8); ctx.lineTo(m + side + 3, H - 8); ctx.stroke();
    }
    if (cur.score && cur.stam) cur.stam.forEach((b, i) => drawStamBar(ctx, i ? W - 18 - STAM_W : 18, 24, H - 24, b, led));
    const cx = (m + side + W) / 2, tw = W - side - 60 - (cur.score && cur.stam ? 2 * (STAM_W + 14) : 0), pl = cur.ping;
    const y = pl ? H * 0.55 : cur.label ? H * 0.64 : H / 2 + 4;
    const pingCol = pl && (pl.red ? PAL.warn : pl.slow ? '#e4ff4a' : '#25d9ff'), ping = pl && (pl.direct ? 'DIRECT PING ' : 'RELAY PING ') + pl.ms + ' MS';
    if (!led) {
      const big = pl ? 76 : cur.label ? 92 : 124, serve = cur.server === 0 || cur.server === 1;
      if (cur.label) inkWord(ctx, cur.label, cx, H * (pl ? 0.2 : 0.23), 40, '#e8f6ff', tw);
      if (pl) inkWord(ctx, ping, cx, H * 0.83, 30, pingCol, tw);
      const half = inkWord(ctx, cur.text, cx, pl ? H * 0.52 : cur.label ? H * 0.62 : H / 2, big, cur.color, serve ? tw - 60 : tw) / 2;
      // a ball by the score of whoever serves (yours on the left)
      if (serve) inkBall(ctx, cur.server === 0 ? cx - half - 30 : cx + half + 30, pl ? H * 0.52 : H * 0.62, 11, { ...BALL_LOOK, neon: false, long: 0, flat: 0, roll: 0.6, ax: 0.6, ay: 0.8, az: 0 });
      return;
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (cur.label) {
      ctx.font = '700 32px Tektur, sans-serif';
      ctx.fillStyle = '#e8f6ff';
      ctx.fillText(cur.label, cx, pl ? H * 0.24 : H * 0.28, tw);
    }
    // the score's ping line, in the ping's colour
    if (pl) {
      ctx.font = '700 22px Tektur, sans-serif';
      ctx.fillStyle = pingCol;
      ctx.fillText(ping, cx, H * 0.84, tw);
    }
    ctx.font = `900 ${pl ? 60 : cur.score ? 76 : cur.label ? 64 : 80}px Tektur, sans-serif`;
    // a ball by the score of whoever serves (yours on the left)
    if (cur.server === 0 || cur.server === 1) {
      const half = Math.min(tw, ctx.measureText(cur.text).width) / 2;
      ctx.beginPath();
      ctx.arc(cur.server === 0 ? cx - half - 16 : cx + half + 16, y - 2, 7, 0, Math.PI * 2);
      ctx.fillStyle = PAL.ball; ctx.fill();
    }
    ctx.fillStyle = cur.color;
    ctx.fillText(cur.text, cx, y, tw);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillText(cur.text, cx, y, tw);
  }

  // A stamina bar down one end of the score sign: a column of STAM_LAMPS
  // lamps, lit from the bottom in the player's colour (red once they're
  // tired, under 35%), the top one dimming as it runs down. The lamps above
  // what's left for the set are struck through in red, as the striped end of
  // the scoreboard's bar.
  const STAM_W = 22;
  function drawStamBar(ctx, x, top, bottom, b, led) {
    const n = STAM_LAMPS, gap = 4, lh = (bottom - top + gap) / n - gap, col = b.tired ? PAL.warn : b.col;
    ctx.save();
    for (let i = 0; i < n; i++) {
      const y = bottom - (i + 1) * (lh + gap) + gap, lo = i / n;
      if (lo >= b.cap - 1e-6) {
        // gone for the set
        ctx.fillStyle = led ? '#140a0d' : 'rgba(255,63,108,0.08)';
        ctx.fillRect(x, y, STAM_W, lh);
        ctx.strokeStyle = led ? 'rgba(255,63,108,0.45)' : 'rgba(255,63,108,0.6)'; ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.rect(x, y, STAM_W, lh); ctx.clip();
        for (let k = -lh; k < STAM_W; k += 8) { ctx.moveTo(x + k, y + lh); ctx.lineTo(x + k + lh, y); }
        ctx.stroke();
        ctx.restore(); ctx.save();
        continue;
      }
      ctx.fillStyle = led ? '#121317' : 'rgba(255,255,255,0.1)';
      ctx.fillRect(x, y, STAM_W, lh);
      const lit = CT.clamp((b.f - lo) * n, 0, 1);
      if (lit <= 0) continue;
      ctx.globalAlpha = 0.35 + 0.65 * lit;
      ctx.fillStyle = col;
      if (!led) { ctx.shadowColor = col; ctx.shadowBlur = 10; }
      ctx.fillRect(x, y, STAM_W, lh);
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // A Hawk-Eye style close-up of a close call, looking down on the court the
  // way you face it: the lines around the bounce, the court the ball had to
  // land in lit up, and the ball's mark where it landed, skidding on the way
  // the ball was going and further the faster it was, zooming in as it comes
  // up. The call and the gap go beside it.
  // call: { m, x, y, vx, vy, box } (m as CT.lineMargin gives it).
  function courtLines() {
    const { SW, DW, HL, SL, LW } = COURT, BW = 2 * LW;
    return [   // [x0, x1, y0, y1], each line's outer edge on the court's edge
      [SW - LW, SW, -HL, HL], [-SW, -SW + LW, -HL, HL],
      [DW - LW, DW, -HL, HL], [-DW, -DW + LW, -HL, HL],
      [-DW, DW, HL - BW, HL], [-DW, DW, -HL, -HL + BW],
      [-SW, SW, SL - LW, SL], [-SW, SW, -SL, -SL + LW],
      [-LW / 2, LW / 2, -SL, SL],
    ];
  }
  // the area the ball had to land in, as [x0, x1, y0, y1]
  function callArea(box) {
    const { SW, HL, SL, LW } = COURT;
    if (!box) return [-SW, SW, -HL, HL];
    const x = box.sign > 0 ? [-LW / 2, SW] : [-SW, LW / 2];
    return [x[0], x[1], box.side === 0 ? -SL : 0, box.side === 0 ? 0 : SL];
  }
  // the nearest point on a line the ball could have landed out over
  function nearestLine(x, y, box) {
    const [x0, x1, y0, y1] = callArea(box);
    if (x < x0 || x > x1 || y < y0 || y > y1) return [CT.clamp(x, x0, x1), CT.clamp(y, y0, y1)];
    const edges = [[x - x0, x0, y], [x1 - x, x1, y]];
    // (the net isn't a line)
    if (!box || box.side === 1) edges.push([y1 - y, x, y1]);
    if (!box || box.side === 0) edges.push([y - y0, x, y0]);
    edges.sort((a, b) => a[0] - b[0]);
    return [edges[0][1], edges[0][2]];
  }

  function drawBoardCall(ctx, r, call, age) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h, R = CT.PHYS.R, m = call.m, out = m > 0;
    const vw = 330, vx = 14, vy = 14, vh = H - 28;   // the close-up's window
    const f = r.human === 1 ? -1 : 1;   // seen from your end of the court
    const sp = Math.hypot(call.vx, call.vy);
    const skid = Math.min(0.14, sp * 0.004);   // how far the mark runs on past the contact
    const dx = sp > 0.1 ? call.vx / sp : 0, dy = sp > 0.1 ? call.vy / sp : 0;
    const [qx, qy] = nearestLine(call.x, call.y, call.box);
    const ox = (call.x + qx) / 2, oy = (call.y + qy) / 2;
    const hx = Math.abs(call.x - qx) / 2 + R + skid + 0.06, hy = Math.abs(call.y - qy) / 2 + R + skid + 0.06;
    const zoom = 1 - Math.pow(1 - Math.min(1, age / 0.6), 3);
    const k = Math.min(vw / (2 * hx), vh / (2 * hy), vh / 0.22) * (0.35 + 0.65 * zoom);   // px per metre
    const PX = (x) => vx + vw / 2 + f * (x - ox) * k, PY = (y) => vy + vh / 2 - f * (y - oy) * k;
    const rect = (q) => {
      const a = PX(q[0]), b = PX(q[1]), c = PY(q[2]), d = PY(q[3]);
      ctx.fillRect(Math.min(a, b), Math.min(c, d), Math.abs(b - a), Math.abs(d - c));
    };
    boardFrame(ctx, r, (vx + vw + W) / 2);
    ctx.save();
    ctx.beginPath(); ctx.rect(vx, vy, vw, vh); ctx.clip();
    // the court as it looks in the current theme: charcoal, or (Concrete
    // 3D) bare concrete with the worn blue paint and plain white lines
    const con = r.want3d;
    ctx.fillStyle = con ? '#4b4744' : CT.scene2d.PAINT.out; ctx.fillRect(vx, vy, vw, vh);   // out
    ctx.fillStyle = con ? '#4a5a70' : CT.scene2d.PAINT.in; rect(callArea(call.box));          // in
    ctx.fillStyle = con ? '#f2f5f8' : PAL.line;
    if (r.quality && !con) { ctx.shadowColor = PAL.line; ctx.shadowBlur = 14; }
    for (const q of courtLines()) rect(q);
    ctx.shadowBlur = 0;
    // the mark: an oval from the back of the contact patch, stretched on
    // along the skid
    const mx = PX(call.x + dx * skid / 2), my = PY(call.y + dy * skid / 2);
    const ang = Math.atan2(-f * dy, f * dx);
    ctx.globalAlpha = Math.min(1, age / 0.35);
    ctx.beginPath();
    ctx.ellipse(mx, my, (R + skid / 2) * k, R * k, ang, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(228,255,74,0.55)'; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = PAL.ball;
    if (r.quality) { ctx.shadowColor = PAL.ballGlow; ctx.shadowBlur = 12; }
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = '#ff3fb4'; ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, W - 16, H - 16);
    ctx.beginPath(); ctx.moveTo(vx + vw + 3, 8); ctx.lineTo(vx + vw + 3, H - 8); ctx.stroke();
    // the call, after the mark has landed
    if (age < 0.35) return;
    const col = out ? PAL.warn : '#3fff9a', cx = (vx + vw + W) / 2, tw = W - vx - vw - 30;
    const mm = Math.max(1, Math.round(Math.abs(m) * 1000));
    const dist = mm < 10 ? mm + ' MM' : Math.round(mm / 10) + ' CM';
    if (!con) {
      inkWord(ctx, out ? 'OUT' : 'IN', cx, H * 0.36, 92, col, tw + 14);
      inkWord(ctx, dist, cx, H * 0.75, 46, '#e8f6ff', tw + 14);
      return;
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '900 60px Tektur, sans-serif';
    ctx.fillStyle = col;
    if (r.quality) { ctx.shadowColor = col; ctx.shadowBlur = 18; }
    ctx.fillText(out ? 'OUT' : 'IN', cx, H * 0.36, tw);
    ctx.shadowBlur = 0;
    ctx.font = '700 36px Tektur, sans-serif';
    ctx.fillStyle = '#e8f6ff';
    ctx.fillText(dist, cx, H * 0.7, tw);
  }

  // ---------------- animated achievements ----------------
  // A few achievements get their own little show on the sign instead of a
  // flashing word (CT.showBillboard's `anim`). Each is drawn afresh every
  // frame from its age in seconds.
  const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
  function neonText(ctx, r, text, x, y, size, color, maxW) {
    if (!r.want3d) { inkWord(ctx, text, x, y - 2, size * 1.3, color, maxW + 20); return; }
    ctx.font = `900 ${size}px Tektur, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    if (r.quality) { ctx.shadowColor = color; ctx.shadowBlur = 18; }
    ctx.fillText(text, x, y, maxW);
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(text, x, y, maxW);
  }
  function boardFrame(ctx, r, cx = BOARD_TEX.w / 2) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h;
    ctx.clearRect(0, 0, W, H);
    if (!r.want3d) { inkPanel(ctx, cx); return; }
    ctx.fillStyle = 'rgba(8,6,22,0.88)';
    ctx.fillRect(0, 0, W, H);
  }
  function boardBorder(ctx) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h;
    ctx.strokeStyle = '#ff3fb4'; ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, W - 16, H - 16);
  }

  // Parallel Parking: PARALLEL and PARKING are two cars. Each drives in
  // along the top lane, stops past its bay and reverses into it, brake
  // lights on, then nudges forward and settles.
  function animParking(ctx, r, age) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h;
    boardFrame(ctx, r);
    // the two bays, side by side along the kerb at the bottom
    const bays = [W * 0.28, W * 0.72], bw = W * 0.42, by = H - 22;
    ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 3; ctx.setLineDash([12, 9]);
    ctx.beginPath();
    for (const e of [bays[0] - bw / 2, bays[0] + bw / 2, bays[1] + bw / 2]) { ctx.moveTo(e, by); ctx.lineTo(e, by - 52); }
    ctx.moveTo(14, by); ctx.lineTo(W - 14, by);
    ctx.stroke(); ctx.setLineDash([]);
    const words = ['PARALLEL', 'PARKING'];
    for (let i = 0; i < 2; i++) {
      const t = age - i * 0.45;
      if (t <= 0) continue;
      const tx = bays[i], ty = by - 30, laneY = 42;
      const pastX = tx + 120;
      let x, y, tilt = 0, braking = false;
      if (t < 0.9) {   // drive in from the right along the lane, slowing
        const k = ease(t / 0.9);
        x = W + 150 + (pastX - W - 150) * k; y = laneY;
      } else if (t < 1.7) {   // reverse in: back and down in an S
        const k = ease((t - 0.9) / 0.8);
        x = pastX + (tx - 14 - pastX) * k; y = laneY + (ty - laneY) * k;
        tilt = Math.sin(k * Math.PI) * 0.22;
        braking = true;
      } else {   // a little nudge forward to straighten up
        const k = ease((t - 1.7) / 0.35);
        x = tx - 14 + 14 * k; y = ty;
        braking = t < 1.85;
      }
      ctx.save();
      ctx.translate(x, y); ctx.rotate(tilt);
      // the body: the word, on wheels
      ctx.font = '900 40px Tektur, sans-serif';
      const w = Math.min(bw - 30, ctx.measureText(words[i]).width + 22);
      ctx.beginPath(); ctx.rect(-w / 2, -22, w, 40);
      if (!r.want3d) { ctx.strokeStyle = INK; ctx.lineWidth = 9; ctx.stroke(); }
      ctx.fillStyle = r.want3d ? 'rgba(37,217,255,0.16)' : '#1d4a86'; ctx.fill();
      ctx.strokeStyle = '#25d9ff'; ctx.lineWidth = 2.5; ctx.stroke();
      neonText(ctx, r, words[i], 0, -1, r.want3d ? 34 : 24, '#25d9ff', w - 16);
      ctx.fillStyle = '#0d0b1c'; ctx.strokeStyle = '#7af6ff'; ctx.lineWidth = 2;
      for (const wx of [-w / 2 + 18, w / 2 - 18]) { ctx.beginPath(); ctx.arc(wx, 19, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
      // headlight at the front (left), tail light at the back, bright when braking
      ctx.fillStyle = '#fff6c0'; ctx.fillRect(-w / 2 - 4, -12, 5, 8);
      ctx.fillStyle = braking ? '#ff3040' : '#7a1020';
      if (braking && r.quality) { ctx.shadowColor = '#ff3040'; ctx.shadowBlur = 14; }
      ctx.fillRect(w / 2 - 1, -12, 5, 8);
      ctx.shadowBlur = 0;
      ctx.restore();
    }
    boardBorder(ctx);
  }

  // The Tentacle: an octopus arm rises from the bottom corner, curls round
  // the words and pulls them in across the sign, then lets go.
  function animTentacle(ctx, r, age) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h, c = CT.CHARACTERS.octopus.colors;
    boardFrame(ctx, r);
    const grow = ease(age / 0.7), pull = ease((age - 0.7) / 0.7), let_go = ease((age - 1.6) / 0.6);
    // where the words are: dragged in from the left, then held in the middle
    const textX = -160 + (W / 2 + 160) * pull;
    // the arm's spine from its base at the bottom left, its tip hooked over the words
    const base = [40, H + 20];
    const tip = [Math.max(70, textX - 200), H * 0.3 - 20 * (1 - grow)];
    const reach = grow * (1 - let_go * 0.85);
    const N = 34, pts = [];
    for (let i = 0; i <= N; i++) {
      const s = (i / N) * reach;
      // up from the base, bending over towards the tip, with a slow wave
      const x = base[0] + (tip[0] - base[0]) * Math.sin(s * Math.PI / 2) + Math.sin(s * 5 + age * 4) * 8 * s;
      const y = base[1] + (tip[1] - base[1]) * Math.sin(s * Math.PI / 2) - 18 * Math.sin(s * Math.PI);
      pts.push([x, y]);
    }
    // the curl at the tip, hooked over the first letter: it carries on
    // from the arm's heading, turning tighter and tighter
    if (reach > 0.5) {
      const curl = Math.min(1, (reach - 0.5) / 0.4);
      let [x, y] = pts[pts.length - 1];
      const [px, py] = pts[pts.length - 2];
      let a = Math.atan2(y - py, x - px), step = 12;
      for (let i = 0; i < 14 * curl; i++) {
        a += 0.5; step *= 0.9;
        x += Math.cos(a) * step; y += Math.sin(a) * step;
        pts.push([x, y]);
      }
    }
    // the words, behind the arm
    neonText(ctx, r, 'THE TENTACLE', textX, H / 2 + 4, 70, c.main, W - 70);
    // the arm: thick at the base, thin at the tip, with suckers along it
    // (on the Cyberpunk court, over its own shape in ink)
    for (const ink of r.want3d ? [0] : [4, 0]) for (let i = 0; i < pts.length; i++) {
      const rad = 18 * (1 - i / (pts.length + 4)) + 2;
      ctx.beginPath(); ctx.arc(pts[i][0], pts[i][1], rad + ink, 0, Math.PI * 2);
      ctx.fillStyle = ink ? INK : c.main; ctx.fill();
    }
    if (r.quality) { ctx.shadowColor = c.glow; ctx.shadowBlur = 10; }
    ctx.fillStyle = '#e8d8ff';
    for (let i = 2; i < pts.length - 2; i += 3) {
      const rad = 4.5 * (1 - i / (pts.length + 4)) + 1;
      ctx.beginPath(); ctx.arc(pts[i][0] + 6, pts[i][1] + 4, rad, 0, Math.PI * 2); ctx.fill();
    }
    ctx.shadowBlur = 0;
    boardBorder(ctx);
  }

  // The Thought: little bubbles float up into a thought cloud; in it the
  // four shots light up one by one, then the name.
  function animThought(ctx, r, age) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h, c = CT.CHARACTERS.philosopher.colors;
    boardFrame(ctx, r);
    const cx = W / 2 + 30, cy = H / 2 - 2;
    // the trail of small bubbles from the bottom left
    const trail = [[50, H - 26, 7], [86, H - 40, 11], [130, H - 54, 15]];
    trail.forEach(([x, y, rad], i) => {
      const k = ease((age - i * 0.12) / 0.2);
      if (k <= 0) return;
      ctx.beginPath(); ctx.arc(x, y, rad * k, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(236,230,255,0.12)'; ctx.fill();
      ctx.strokeStyle = c.main; ctx.lineWidth = 2.5; ctx.stroke();
    });
    // the cloud: puffs round an oval, popping up to size
    // (it overshoots a touch as it pops)
    const pk = Math.min(1, Math.max(0, (age - 0.4) / 0.3));
    const pop = pk * (1 + 0.12 * Math.sin(pk * Math.PI));
    if (pop > 0) {
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(pop, pop);
      const rx = 165, ry = 38, pr = 26;
      ctx.beginPath();
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.moveTo(Math.cos(a) * rx + pr, Math.sin(a) * ry);
        ctx.arc(Math.cos(a) * rx, Math.sin(a) * ry, pr, 0, Math.PI * 2);
      }
      // outlined first, then filled over, so only the cloud's outer edge shows
      if (!r.want3d) {
        ctx.moveTo(rx, 0); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = INK; ctx.lineWidth = 12; ctx.stroke();
      }
      ctx.strokeStyle = c.main; ctx.lineWidth = 5;
      if (r.quality) { ctx.shadowColor = c.glow; ctx.shadowBlur = 12; }
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#1a1538'; ctx.fill();
      ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.fillStyle = '#1a1538'; ctx.fill();
      ctx.restore();
    }
    if (age < 0.7) { boardBorder(ctx); return; }
    if (age < 2.1) {
      // the four shots, ticked off in turn
      // spaced out by their widths, across the middle of the cloud
      const shots = ['FH', 'BH', 'VOL', 'SMASH'], size = r.want3d ? 32 : 27, gap = 24;
      ctx.font = r.want3d ? `900 ${size}px Tektur, sans-serif` : `${size * 1.3}px "Lilita One", Tektur, sans-serif`;
      const ws = shots.map((s) => ctx.measureText(s).width);
      let x = cx - (ws.reduce((a, b) => a + b, 0) + gap * 3) / 2;
      shots.forEach((s, i) => {
        const lit = age > 0.8 + i * 0.28, mid = x + ws[i] / 2;
        neonText(ctx, r, s, mid, cy - 8, size, lit ? c.glow : r.want3d ? 'rgba(236,230,255,0.25)' : '#5a5288', 200);
        if (lit) neonText(ctx, r, '✓', mid, cy + 26, 20, '#3fff9a', 40);
        x += ws[i] + gap;
      });
    } else {
      const k = Math.min(1, (age - 2.1) / 0.2);
      ctx.globalAlpha = k;
      neonText(ctx, r, 'THE THOUGHT', cx, cy + 2, 54, c.glow, 330);
      ctx.globalAlpha = 1;
    }
    boardBorder(ctx);
  }
  // Rocket Serve: a rocket streaks across the sign leaving a burning trail,
  // and the serve's speed is left glowing where it passed, then the name.
  function animRocket(ctx, r, age, data) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h;
    boardFrame(ctx, r);
    const fly = Math.min(1, age / 0.9), y = H / 2 + 6;
    const k = fly * fly;   // speeding up as it goes
    const rx = -60 + (W + 160) * k;
    // the trail: a flame-coloured streak fading behind the rocket
    const tail = Math.max(14, Math.min(rx, W) - 320 + 420 * Math.max(0, age - 0.9));
    if (rx > 14 && tail < W - 14) {
      const g = ctx.createLinearGradient(tail, 0, Math.min(rx, W), 0);
      const fade = Math.max(0, 1 - Math.max(0, age - 1.2) / 0.8);
      g.addColorStop(0, `rgba(255,63,108,${0.05 * fade})`);
      g.addColorStop(0.7, `rgba(255,140,40,${0.55 * fade})`);
      g.addColorStop(1, `rgba(255,236,120,${0.9 * fade})`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(tail, y);
      ctx.lineTo(Math.min(rx, W - 14), y - 12);
      ctx.lineTo(Math.min(rx, W - 14), y + 12);
      ctx.closePath(); ctx.fill();
      // sparks left behind
      ctx.fillStyle = `rgba(255,200,80,${fade})`;
      for (let i = 0; i < 18; i++) {
        const sx = 20 + ((i * 97) % (W - 40));
        if (sx > rx) continue;
        const drift = (age - sx / (W + 160)) * 30;
        ctx.fillRect(sx, y + Math.sin(i * 2.3) * 14 + drift * Math.sin(i), 3, 3);
      }
    }
    // the speed, burnt in where the rocket passed, then the name under it
    const kmh = data && data.kmh ? Math.round(data.kmh) + ' KM/H' : null;
    if (age > 0.5) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, Math.min(W, rx - 30), H); ctx.clip();
      if (kmh && age < 2.2) neonText(ctx, r, kmh, W / 2, y - 4, 76, '#ffb23a', W - 70);
      ctx.restore();
    }
    if (age >= 2.2 || (!kmh && age > 1)) {
      ctx.globalAlpha = Math.min(1, (age - (kmh ? 2.2 : 1)) / 0.2);
      neonText(ctx, r, 'ROCKET SERVE', W / 2, y - 4, 66, '#ff8a3a', W - 70);
      ctx.globalAlpha = 1;
    }
    // the rocket itself, nose to the right
    if (rx < W + 60) {
      ctx.save();
      ctx.translate(rx, y);
      if (!r.want3d) {
        ctx.beginPath(); ctx.moveTo(34, 0); ctx.quadraticCurveTo(18, -14, -16, -12); ctx.lineTo(-28, -22); ctx.lineTo(-22, 0); ctx.lineTo(-28, 22); ctx.lineTo(-16, 12); ctx.quadraticCurveTo(18, 14, 34, 0); ctx.closePath();
        ctx.strokeStyle = INK; ctx.lineWidth = 8; ctx.lineJoin = 'round'; ctx.stroke();
      }
      ctx.fillStyle = '#e8f6ff';
      ctx.beginPath(); ctx.moveTo(34, 0); ctx.quadraticCurveTo(18, -14, -16, -12); ctx.lineTo(-16, 12); ctx.quadraticCurveTo(18, 14, 34, 0); ctx.fill();
      ctx.fillStyle = '#ff3f6c';
      ctx.beginPath(); ctx.moveTo(-16, -12); ctx.lineTo(-28, -22); ctx.lineTo(-22, -6); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-16, 12); ctx.lineTo(-28, 22); ctx.lineTo(-22, 6); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#25d9ff';
      ctx.beginPath(); ctx.arc(10, 0, 5, 0, Math.PI * 2); ctx.fill();
      // the exhaust flame, flickering
      ctx.fillStyle = '#ffd23a';
      if (r.quality) { ctx.shadowColor = '#ff8a3a'; ctx.shadowBlur = 16; }
      const fl = 22 + Math.sin(age * 60) * 6;
      ctx.beginPath(); ctx.moveTo(-16, -7); ctx.lineTo(-16 - fl, 0); ctx.lineTo(-16, 7); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    boardBorder(ctx);
  }
  const BOARD_ANIMS = { parking: animParking, tentacle: animTentacle, thought: animThought, rocket: animRocket };

  // The building next door, under the billboard: as wide as the sign plus
  // 8 m, 14 m deep, its roof NEXT_DROP below ours (the same block as in the
  // 3D themes).
  const NEXT_DROP = 2.2;
  function drawBillboard(ctx, r) {
    const B = BOARD, z1 = B.z + B.h;
    // an online guest plays from the other end, so the sign stands over
    // their far court instead (turned half round, so it still reads left to right)
    const f = r.human === 1 ? -1 : 1;
    const ca = f * Math.cos(B.turn), sa = f * Math.sin(B.turn);
    // a point on the sign, u across it from 0 (left) to 1 (right)
    const at = (u, z) => proj(r, f * B.x + (u - 0.5) * B.w * ca, f * B.y + (u - 0.5) * B.w * sa, z);
    const tl = at(0, z1), tr = at(1, z1);
    if (tl.behind || tr.behind) return;
    if (Math.max(tl.x, tr.x) < 0 || Math.min(tl.x, tr.x) > r.W) return;
    // it stands past our roof's edge, on the roof of the building next door
    CT.scene2d.drawNextDoor(ctx, r, f, ca, sa);
    CT.scene2d.drawBoardFrame(ctx, at);
    const { src, on, photo } = boardSource(r);
    // The sign is turned, so its near end looks taller than its far end.
    // Drawn as thin vertical strips, each mapped from its own corners: as many
    // as it takes for the steps between them not to show.
    const bl = at(0, B.z), br = at(1, B.z), lean = Math.abs((bl.y - tl.y) - (br.y - tr.y)) * r.dpr;
    const W = BOARD_TEX.w, H = BOARD_TEX.h, N = Math.max(2, Math.min(10, Math.ceil(lean / 0.7))), sw = W / N;
    const base = ctx.getTransform();
    ctx.save();
    ctx.globalAlpha = on;
    ctx.imageSmoothingQuality = 'high';
    for (let i = 0; i < N; i++) {
      const a0 = at(i / N, z1), a1 = at((i + 1) / N, z1), b0 = at(i / N, B.z);
      ctx.setTransform(base);
      ctx.transform((a1.x - a0.x) / sw, (a1.y - a0.y) / sw, (b0.x - a0.x) / H, (b0.y - a0.y) / H, a0.x, a0.y);
      ctx.drawImage(src, i * sw, 0, Math.min(sw + 1, W - i * sw), H, 0, 0, Math.min(sw + 1, W - i * sw), H);
      // the photo, where it has slid to
      const x0 = Math.max(i * sw, PHOTO_IN), x1 = Math.min(i * sw + sw + 1, PHOTO_IN + PHOTO_SIDE);
      if (photo && x1 > x0) ctx.drawImage(photo, x0 - PHOTO_IN, photo.at, x1 - x0, PHOTO_SIDE, x0 - i * sw, PHOTO_IN, x1 - x0, PHOTO_SIDE);
    }
    ctx.restore();
    CT.scene2d.drawBoardTube(ctx, at);
  }

  // What the sign shows this frame: its picture (a canvas BOARD_TEX in size,
  // whose `key` changes when it's redrawn, or is null while it's redrawn
  // every frame), how bright it is (`on`, 0-1: a new word flickers on) and, on
  // the flat sign, the photo to hang over it.
  function resetCtx(ctx) {
    if (ctx.reset) { ctx.reset(); return; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.shadowBlur = 0; ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
  }
  function boardSource(r) {
    const now = performance.now() / 1000;
    const cur = boardText(r, now);
    // a new word flickers on, then hums (barely, on the drawn sign)
    const age = now - cur.from;
    // (no flicker for someone who has asked their phone for less motion)
    const on = cur.anim ? 1 : age < 0.35 && !CALM ? (Math.floor(age * 24) % 2 ? 0.25 : 1) : r.want3d ? 0.88 + 0.12 * Math.sin(now * 3) : 0.96 + 0.04 * Math.sin(now * 3);
    let src, photo = null;
    if (cur.ad) {
      // a picture that doesn't change: drawn once per ad
      src = r.boardPhotoTex || (r.boardPhotoTex = document.createElement('canvas'));
      if (src.width !== BOARD_TEX.w) { src.width = BOARD_TEX.w; src.height = BOARD_TEX.h; }
      const key = 'ad|' + cur.ad.src;
      if (src.key !== key) { src.key = key; src.still = null; drawBoardAd(src.getContext('2d', KEEP), cur.ad); }
    } else if (cur.photo || cur.score || cur.call !== undefined || cur.anim) {
      src = r.boardPhotoTex || (r.boardPhotoTex = document.createElement('canvas'));
      if (src.width !== BOARD_TEX.w) { src.width = BOARD_TEX.w; src.height = BOARD_TEX.h; }
      // A sign redrawn every frame is slow to show (the browser has to send
      // the new picture to the graphics chip each time), so the score and
      // the photo are kept until something on them changes: the score
      // between points, the photo each time its slide moves on a whole pixel
      // of the sign (about ten times a second). The line-call close-up zooms,
      // so it is drawn every frame.
      const pl = cur.ping, step = cur.score || !cur.photo ? -1 : photoStep(now, cur.photo), slide = r.want3d ? step : -1;
      if (step >= 0 && !r.want3d) photo = photoStrip(r, cur.photo, step);
      // (still: all of it but where the photo has slid to)
      const still = cur.score || cur.photo ? [cur.photo ? cur.photo.src.length + cur.photo.src.slice(-24) : '', cur.text, cur.label, cur.server, cur.stamKey || '', cur.color, pl ? [pl.ms, pl.red, pl.slow, pl.direct].join() : '', r.quality, fontReady(), !!r.want3d].join('|') : null;
      const key = still === null ? null : slide + '|' + still;
      if (key === null || src.key !== key) {
        const slid = src.key != null && still !== null && src.still === still;
        src.key = key; src.still = still;
        const sc = src.getContext('2d', KEEP);
        // (the sign's canvas is shared by the score, the photo, the line
        // calls and the animations: start each picture from a clean slate)
        if (!slid) resetCtx(sc);
        if (cur.photo || cur.score) drawBoardPhoto(sc, r, now, cur, slid);
        else if (cur.anim) BOARD_ANIMS[cur.anim](sc, r, age, cur.data);
        else drawBoardCall(sc, r, cur.call, age);
      }
    } else src = boardTexture(r, cur.text, cur.color);
    return { src, on, photo };
  }

  // Flash a word on the billboard for `secs` seconds. With `anim` (an id in
  // BOARD_ANIMS) the sign plays that animation instead of the word.
  // `data` is anything the animation shows, such as Rocket Serve's { kmh }.
  // With `hold` (an achievement) nothing without it can replace the sign
  // until it's done: Parallel Parking goes up mid-rally, so the point's
  // OOPS or OMG would otherwise cut it off.
  function showBillboard(r, text, color, secs, anim, data, hold) {
    if (!hold && boardHeld(r)) return;
    const now = performance.now() / 1000;
    r.board = { text, color: color || '#e4ff4a', from: now, until: now + (secs || 2.5), anim: BOARD_ANIMS[anim] ? anim : null, data, hold: !!hold };
  }
  function boardHeld(r) { return !!(r.board && r.board.hold && performance.now() / 1000 < r.board.until); }

  // Zen mode's score for the billboard: { text, label, server } (server 0 is
  // you, 1 the other player, -1 nobody), or null to go back to the tag.
  // s.stam (optional): [yours, theirs], each { f, cap, tired, col }: stamina
  // and what's left of it this set (0-1), under 35% or not, and the colour.
  function showScore(r, s) {
    if (!s) { r.score = null; return; }
    const was = r.score;
    // the bars go in quarter lamps, so the sign is only redrawn when one changes
    const stam = s.stam ? s.stam.map((b) => ({ ...b, f: stamStep(b.f), cap: stamStep(b.cap) })) : null;
    const key = stam ? stam.map((b) => [b.f, b.cap, b.tired, b.col].join()).join('|') : '';
    if (was && was.text === s.text && was.label === s.label && was.server === s.server && was.stamKey === key) return;
    // flickers on when the points change (not when the stamina does)
    r.score = { ...s, stam, stamKey: key, from: was && was.text === s.text ? was.from : performance.now() / 1000 };
  }
  const STAM_LAMPS = 8;
  const stamStep = (f) => Math.round(CT.clamp(f, 0, 1) * STAM_LAMPS * 4) / (STAM_LAMPS * 4);

  // The Timing circle setting: { ring: false } hides the rings round the
  // ball and the toss, and the glow rings at the players' feet. (main.js leaves out the landing X when hints are off.)
  function setGuides(r, o) { r.noRing = !o.ring; r.noFeet = !o.feet; }

  // Online lag for the billboard: { ms, red, held }, or null to hide it.
  function showPing(r, p) {
    const was = r.ping;
    if (!p) { r.ping = null; return; }
    // flickers on when it first shows, turns red, or pauses the match
    const from = was && was.red === p.red && was.held === p.held && was.direct === p.direct ? was.from : performance.now() / 1000;
    r.ping = { ...p, from };
  }

  // The other player in an online match, for the billboard: { name, pic }
  // (pic a data URL, or ''), or null to go back to the tag and photo.
  function showOpponent(r, o) {
    if (!o) { r.opponent = null; return; }
    let img = null;
    if (o.pic) { img = new Image(); img.src = o.pic; }
    r.opponent = { name: (o.name || 'PLAYER').toUpperCase(), img, from: performance.now() / 1000 };
  }

  // Put a close line call up on the billboard for `secs` seconds (the
  // engine's lineCall event).
  function showLineCall(r, call, secs) {
    if (boardHeld(r)) return;
    const now = performance.now() / 1000;
    r.board = { call, from: now, until: now + (secs || 3) };
  }

  // ---------------- the lot ----------------
  const LAMPS = [[-7.7, 16.5, '#ffb04a'], [7.7, 16.5, '#ffb04a'], [-7.7, 3, '#ff4fc0'], [7.7, -3, '#3fdcff'], [-7.7, -12, '#ffb04a'], [7.7, -15, '#ffb04a']];
  const STALL_IN = 8.0, STALL_OUT = 13.2, STALL_W = 2.6;
  const CARS = (() => {
    const cars = [];
    for (const sx of [-1, 1]) {
      let k = 0;
      for (let y = -19.5; y < LOT_EDGE - STALL_W; y += STALL_W, k++) {
        if (hash(k * 7.3 + sx * 3.3) < 0.38) continue;
        cars.push({ x: sx * (STALL_IN + 0.5 + 2.15 + hash(k * 1.9) * 0.3), y: y + STALL_W / 2, sx, k });
      }
    }
    // two rows parked end to end behind the near baseline, out to the roof edge
    for (const y of [-17.6, -20.1]) {
      for (const x of [-5, 0, 5]) {
        const k = 40 + Math.round(x + y * 3);
        if (hash(k * 2.9) < 0.2) continue;
        cars.push({ x: x + (hash(k * 1.3) - 0.5) * 0.4, y, sx: x < 0 ? -1 : 1, k });
      }
    }
    return cars;
  })();

  // ---------------- players, ball, guides ----------------
  // The ball's shadow under the floodlights: tight and dark on the ground,
  // wider and fainter as the ball climbs, so its height can be read.
  // rad is the shadow's radius in metres at height 0.
  function ballShadow(z, rad) {
    const h = CT.clamp(z / 4, 0, 1);
    return { rad: rad * (1 + 1.4 * h), alpha: 0.55 - 0.37 * h };
  }

  function drawShadow(ctx, r, x, y, rad, alpha) {
    if (groundEllipse(ctx, r, x, y, rad)) { ctx.fillStyle = `rgba(0,0,0,${alpha})`; ctx.fill(); }
  }

  // Animation-only state per player (visual, never fed back to the game):
  // smoothed running speed, sideways lean in screen space, stride phase that
  // advances with distance run, and a backswing as the ball comes in.
  function playerAnim(r, g, p, pos) {
    const a = r.anim[p.side] || (r.anim[p.side] = { t: p.anim, spd: 0, lean: 0, stride: p.side * 1.7, prep: 0, prepWing: 'fh' });
    let dt = p.anim - a.t;
    a.t = p.anim;
    if (!(dt > 0 && dt < 0.2)) dt = 0;
    const v = p.moving ? p.v : 0;
    let side = 0;
    if (v > 0) {
      const q = proj(r, p.x + p.dirX, p.y + p.dirY, 0);
      if (!q.behind) side = (q.x - pos.x) / pos.s;   // metres across the screen per metre run
    }
    const target = Math.min(1, v / p.ch.speed);
    const ease = 1 - Math.exp(-dt * 10);
    a.spd += (target - a.spd) * ease;
    a.lean += (Math.max(-1, Math.min(1, side * target)) - a.lean) * ease;
    a.stride += v * dt * 2.3;

    let prep = 0;
    const b = g.ball;
    if (g.phase === 'rally' && b.active && b.inFlight && b.lastHitter !== p.side && p.swing < 0) {
      const closing = -p.fwd * b.vel.y;
      const dist = p.fwd * (b.pos.y - p.y);
      if (closing > 1 && dist > -0.5) prep = Math.max(0, Math.min(1, 1 - (dist / closing - 0.08) / 0.5));
      if (prep > 0 && a.prep === 0) a.prepWing = (b.pos.x - p.x) * p.fwd >= -0.05 ? 'fh' : 'bh';
    }
    a.prep = prep;
    return a;
  }

  function drawPlayer(ctx, r, g, p) {
    p = CT.shownPlayer(g, p);   // (one step on after a lunge)
    const pos = proj(r, p.x, p.y, 0);
    if (pos.behind) return;
    drawShadow(ctx, r, p.x, p.y, 0.55, 0.45);
    // (people2d.js: the shadows the lamps throw, this, then the player)
    CT.drawPlayer2d(ctx, r, g, p, playerPose(r, g, p, pos), () => {
      // the glow ring at the feet (gone with Settings > Position ring off)
      if (r.noFeet) return;
      ctx.save();
      ctx.strokeStyle = p.ch.colors.glow;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1.5;
      if (groundEllipse(ctx, r, p.x, p.y, 0.6)) ctx.stroke();
      ctx.restore();
    });
  }

  // How a player stands this frame, for CT.drawPlayer2d and people3d.js. pos is their feet
  // on screen (proj).
  function playerPose(r, g, p, pos) {
    const a = playerAnim(r, g, p, pos);
    return {
      t: p.anim,
      facing: p.side === r.human ? 'back' : 'front',
      swing: p.swing,
      wing: p.swingWing,
      running: p.moving,
      toss: g.phase === 'toss' && g.server === p.side && p.swing < 0,
      speed: a.spd, lean: a.lean, stride: a.stride,
      prep: a.prep, prepWing: a.prepWing,
      // seconds since a jumping shot's contact (CT.JUMP: air, then landing), or -1
      jump: CT.jumpPhase ? CT.jumpPhase(g, p) : -1,
      lod: r.quality,
    };
  }

  // The ball's on-screen radius and glow radius (CSS px) at dist metres
  // from the eye (render3d.js sizes its sphere and glow with this too).
  // A real ball is 6.7 cm across (0.0335 m radius).
  // Chase view: twice life size, so it reads from up high. Below FAR_PX it
  // shrinks at half the rate of the court round it, which keeps the far
  // ball in sight. (It used to stop at 2.8 px, on a narrow phone from the near
  // service line on, and a ball that stays the same while the court shrinks
  // looks as if it grows: Rahul on a Realme X10.)
  // First person: you stand on the court, so twice life size looked too big
  // there (Rahul, 2026-12-14); it is 1.5x life size, floored at 2 px so the
  // far ball still reads. Capped when it flies past your face.
  const BALL_R = 0.0335;
  const FAR_PX = 3.4, FAR_RATE = 0.5;
  function ballSize(r, dist) {
    const f = r.cam.f, d = Math.max(0.05, dist);
    const t = (0.075 * f) / d;   // twice life size
    const rad = r.view === 'first'
      ? Math.min(r.H * 0.04, Math.max(2, (BALL_R * 1.5 * f) / d))
      : Math.min(r.H * 0.04, t > FAR_PX ? t : FAR_PX * Math.pow(t / FAR_PX, FAR_RATE));
    return { rad, glow: rad * 4 };
  }

  // How hot the ball's trail burns: 0 for an ordinary shot, up to 1 for the
  // fastest (from about 110 km/h), fading to white-hot yellow at the ball.
  // (not the real ball, Rahul: it keeps its faint streak whatever the pace)
  function trailHeat(r) {
    const h = !r.realBall && r.fx && r.fx.heat;
    return h ? CT.clamp((h.pow - 0.45) / 0.45, 0, 1) : 0;
  }
  // (riding right behind the ball its trail points back at you, a pole down
  // the screen: it fades away as the ball cam comes in)
  function trailWidth(r) { return r.fx && r.fx.hero ? 1 - CT.clamp(r.fx.hero.w, 0, 1) : 1; }
  function drawBall(ctx, r, g) {
    const b = g.ball;
    // (nor once it has gone over the edge of the roof and dropped below the
    // deck: the flat court has no depth to hide it behind)
    if (!b.active || b.pos.z < 0) return;
    const sh = ballShadow(b.pos.z, 0.09);
    // (no shadow on the deck once it's gone over the edge of the roof)
    if (CT.onDeck(b.pos.x, b.pos.y)) drawShadow(ctx, r, b.pos.x, b.pos.y, sh.rad, sh.alpha);
    const p = proj(r, b.pos.x, b.pos.y, b.pos.z);
    if (p.behind) return;
    drawTrail(ctx, r, g);
    // (by straight-line distance in first person, so it doesn't swell
    // at the edge of the view; by view depth in the chase view, as before)
    const s = r.view === 'first' ? sizeAt(r, b.pos.x, b.pos.y, b.pos.z) : p.s;
    const rad = ballSize(r, r.cam.f / Math.max(1e-6, s)).rad, v = b.vel, c = r.cam;
    // drawn out along its flight at pace, and pressed flat as it bounces
    const vx = v.x * c.R.x + v.y * c.R.y + v.z * c.R.z, vy = v.x * c.U.x + v.y * c.U.y + v.z * c.U.z;
    const o = BALL_LOOK;
    o.long = b.inFlight ? CT.clamp((Math.hypot(vx, vy) - 6) / 24, 0, 1) * 0.24 : 0;
    o.dir = Math.atan2(-vy, vx);
    o.flat = b.inFlight && Math.abs(v.z) > 1.5 ? CT.clamp(1 - b.pos.z / 0.16, 0, 1) * 0.3 : 0;
    // its seam rolls the way it spins, slowly enough to follow
    const dt = g.time - (r.rollAt || 0); r.rollAt = g.time;
    if (dt > 0 && dt < 0.2) r.roll = ((r.roll || 0) + dt * (b.spin < 0 ? -1 : 1) * (7 + 6 * Math.min(1, Math.abs(b.spin)))) % (Math.PI * 2);
    o.roll = r.roll || 0;
    const h = Math.hypot(v.x, v.y) || 1, ax = -v.y / h, ay = v.x / h;
    o.ax = ax * c.R.x + ay * c.R.y; o.ay = ax * c.U.x + ay * c.U.y; o.az = -(ax * c.F.x + ay * c.F.y);
    if (h === 1) { o.ax = 1; o.ay = o.az = 0; }
    o.neon = !r.realBall;
    inkBall(ctx, p.x, p.y, rad, o);
  }

  // The ball's tail: one tapering ribbon, in flat steps of colour
  function drawTrail(ctx, r, g) {
    const T = g.trail, trailK = trailWidth(r);
    if (T.length < 2 || trailK <= 0.02) return;
    const heat = trailHeat(r);
    // (a fast shot's trail runs the whole length kept, an ordinary one 10)
    const i0 = heat > 0 ? 1 : Math.max(1, T.length - 9), len = T.length - i0;
    // from: where along the tail this step starts; w: how much of its width
    const ribbon = (from, to, w, col) => {
      ctx.beginPath();
      for (let i = i0; i < T.length; i++) {
        const u0 = (i - i0) / len, u1 = (i - i0 + 1) / len;
        if (u1 <= from || u0 >= to) continue;
        const s = segment(r, [T[i - 1].x, T[i - 1].y, T[i - 1].z], [T[i].x, T[i].y, T[i].z]);
        if (!s) continue;
        const dx = s[1].x - s[0].x, dy = s[1].y - s[0].y, d = Math.hypot(dx, dy);
        if (d < 0.01) continue;
        const wide = (u, q) => (Math.max(1.5, 0.08 * q.s) * Math.max(0, (u - from) / (1 - from)) * w * trailK) / 2 / d;
        const a = wide(u0, s[0]), b = wide(u1, s[1]);
        ctx.moveTo(s[0].x - dy * a, s[0].y + dx * a); ctx.lineTo(s[1].x - dy * b, s[1].y + dx * b);
        ctx.lineTo(s[1].x + dy * b, s[1].y - dx * b); ctx.lineTo(s[0].x + dy * a, s[0].y - dx * a);
        ctx.closePath();
      }
      ctx.fillStyle = col; ctx.fill();
    };
    if (r.realBall) { ribbon(0, 1, 1, 'rgba(225,232,170,0.16)'); ribbon(0.5, 1, 0.8, 'rgba(225,232,170,0.16)'); return; }   // only a faint streak
    if (heat > 0) {   // a power shot's burns from magenta through orange to yellow
      const k = 0.45 + 0.4 * heat;
      ribbon(0, 1, 1.15, `rgba(255,70,150,${0.7 * k})`); ribbon(0.3, 1, 1.1, `rgba(255,138,70,${k})`); ribbon(0.62, 1, 1, `rgba(255,236,84,${k})`);
      return;
    }
    ribbon(0, 1, 1, 'rgba(198,255,46,0.3)'); ribbon(0.45, 1, 0.8, 'rgba(236,255,110,0.5)');
  }

  // A tennis ball drawn like the players: ink round it, flat yellow with one
  // step of shade, and its seam. rad: radius in px. o: long, flat (how far
  // it's stretched along dir, and pressed down), roll about the axis ax, ay, az
  // (across, up, towards you), neon (with a halo).
  const BALL_LOOK = { long: 0, flat: 0, dir: 0, roll: 0, ax: 1, ay: 0, az: 0, neon: true };
  const SEAM = Array.from({ length: 33 }, (_, i) => { const t = (i / 32) * Math.PI * 2; return [0.72 * Math.cos(t) + 0.28 * Math.cos(3 * t), 0.72 * Math.sin(t) - 0.28 * Math.sin(3 * t), 0.898 * Math.sin(2 * t)]; });
  function inkBall(ctx, x, y, rad, o) {
    const TAU = Math.PI * 2;
    // (the halo hugs the ball as it comes close)
    if (o.neon) for (const [k, a] of [[1.9, 0.14], [0.9, 0.26]]) { ctx.fillStyle = hexA(PAL.ballGlow, a); ctx.beginPath(); ctx.arc(x, y, rad * (1 + k * Math.min(1, 7 / rad)), 0, TAU); ctx.fill(); }
    ctx.save();
    ctx.translate(x, y + rad * o.flat);
    if (o.flat) ctx.scale(1 + o.flat * 0.6, 1 - o.flat);
    if (o.long) { ctx.rotate(o.dir); ctx.scale(1 + o.long, 1 - o.long * 0.45); ctx.rotate(-o.dir); }
    const ink = CT.clamp(rad * 0.17, 0.6, 2);
    ctx.fillStyle = '#0c0720'; ctx.beginPath(); ctx.arc(0, 0, rad + ink, 0, TAU); ctx.fill();
    ctx.fillStyle = o.neon ? '#a6d61e' : '#8fa51c'; ctx.beginPath(); ctx.arc(0, 0, rad, 0, TAU); ctx.fill();
    // (the light is above, to the left)
    ctx.fillStyle = o.neon ? '#ecff52' : '#dcec45';
    ctx.beginPath(); ctx.arc(0, 0, rad, 2.55, 6.05); ctx.quadraticCurveTo(rad * 0.62, rad * 0.75, Math.cos(2.55) * rad, Math.sin(2.55) * rad); ctx.fill();
    if (rad >= 3) {
      const { ax, ay, az } = o, co = Math.cos(o.roll), si = Math.sin(o.roll), k = 1 - co;
      ctx.beginPath();
      let on = false;
      for (const [px, py, pz] of SEAM) {
        const d = (ax * px + ay * py + az * pz) * k;
        const X = px * co + (ay * pz - az * py) * si + ax * d, Y = py * co + (az * px - ax * pz) * si + ay * d, Z = pz * co + (ax * py - ay * px) * si + az * d;
        if (Z < 0.05) { on = false; continue; }
        if (on) ctx.lineTo(X * rad * 0.97, -Y * rad * 0.97); else ctx.moveTo(X * rad * 0.97, -Y * rad * 0.97);
        on = true;
      }
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.strokeStyle = '#fbffe6'; ctx.lineWidth = Math.max(0.8, rad * 0.17); ctx.stroke();
    }
    ctx.restore();
  }

  function ringOnBall(r, b) {
    const c = r.cam;
    const v = toCam(c, b.pos.x, b.pos.y, b.pos.z);
    // a ball level with or behind the eye is pinned to the side it's on
    const p = v.z > NEAR ? fromCamToScreen(c, v) : { x: c.cx + Math.sign(v.x || 1) * 1e4, y: c.cy };
    const m = 40;
    return { x: CT.clamp(p.x, m, r.W - m), y: CT.clamp(p.y, r.top + m, r.H - r.bottom - m) };
  }

  // The ring that closes as the ball reaches you: swipe as it closes.
  // In first person the contact point is beside your head, off-screen, so
  // the ring rides on the ball instead, kept inside the screen edges, and is
  // drawn over the scenery.
  function drawTimingRing(ctx, r, g, info) {
    if (!info || info.t >= 0.9) return;
    const first = r.view === 'first';
    const c = first ? ringOnBall(r, g.ball) : proj(r, info.x, info.y, info.z);
    if (c.behind) return;
    const base = first ? 16 : Math.max(9, 0.16 * c.s);
    const rad = base + info.t * 70;
    ctx.save();
    ctx.strokeStyle = info.reach ? PAL.guide : PAL.warn;
    ctx.globalAlpha = 0.35 + 0.65 * (1 - info.t / 0.9);
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(c.x, c.y, rad, 0, Math.PI * 2); ctx.stroke();
    ctx.globalAlpha = 0.9;
    ctx.beginPath(); ctx.arc(c.x, c.y, base, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  function drawGuides(ctx, r, g, human, info, land) {
    const p = g.players[human];
    if (Math.hypot(p.tx - p.x, p.ty - p.y) > 0.3) {
      ctx.save();
      ctx.strokeStyle = 'rgba(37,217,255,0.7)';
      ctx.lineWidth = 1.5;
      if (groundEllipse(ctx, r, p.tx, p.ty, 0.35)) ctx.stroke();
      ctx.restore();
    }
    if (land) {
      ctx.save();
      ctx.strokeStyle = 'rgba(228,255,74,0.7)';
      ctx.lineWidth = 2;
      const L = land, k = 0.3;
      strokeSeg(ctx, r, [L.x - k, L.y - k], [L.x + k, L.y + k]);
      strokeSeg(ctx, r, [L.x + k, L.y - k], [L.x - k, L.y + k]);
      ctx.restore();
    }
    if (r.noRing) return;
    if (r.view !== 'first') drawTimingRing(ctx, r, g, info);
    if (g.phase === 'toss' && g.server === human) {
      const peakZ = 1.5 + (5.3 * 5.3) / (2 * 9.81);
      const c = proj(r, p.x + p.fwd * 0.25, p.y + p.fwd * 0.35, peakZ);
      if (!c.behind) {
        const pulse = 1 + 0.12 * Math.sin(g.wall * 14);
        ctx.save();
        ctx.strokeStyle = PAL.guide; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(c.x, c.y, Math.max(10, 0.2 * c.s) * pulse, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }
  }

  // First person: your racket in the corner of the screen. It sits ready on
  // the forehand side, drops back as the ball comes in, and sweeps across
  // the bottom of the view on a groundstroke or down from above on a serve.
  function drawRacketView(ctx, r, g, p) {
    const a = playerAnim(r, g, p, { x: r.W / 2, s: 1 });
    const u = Math.min(r.W, r.H - r.top);
    const W = r.W, base = r.H;
    let side, hx, hy, ang;   // hand position, racket angle (0 = pointing up)
    if (p.swing >= 0) {
      const e = 1 - Math.pow(1 - Math.min(1, p.swing), 3);
      if (p.swingWing === 'serve' || p.swingWing === 'oh') {
        side = 1;
        hx = W * (0.78 - 0.4 * e); hy = base - u * (0.55 - 0.5 * e);
        ang = 0.2 - e * 2.6;
      } else {
        side = p.swingWing === 'bh' ? -1 : 1;
        const t = 1 - 2 * e;   // +1 out wide on the stroke side, -1 across the body
        hx = W / 2 + side * W * 0.42 * t; hy = base - u * (0.1 + 0.1 * (1 - t * t));
        ang = side * (0.9 * t - 0.2);
      }
    } else {
      const prep = a.prep;
      side = prep > 0 && a.prepWing === 'bh' ? -1 : 1;
      const bob = Math.sin(p.anim * 7) * u * 0.006 * (1 + a.spd * 3);
      hx = W / 2 + side * W * (0.3 + 0.15 * prep); hy = base - u * (0.12 - 0.04 * prep) + bob;
      ang = side * (0.35 + 0.9 * prep);
    }
    const len = u * 0.2, rx = u * 0.085, ry = u * 0.11;
    const col = p.ch.colors.glow;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(ang);
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, u * 0.06); ctx.lineTo(0, -len + ry * 0.2);   // grip, inked so it shows on the dark court
    ctx.strokeStyle = '#0c0720'; ctx.lineWidth = u * 0.036; ctx.stroke();
    ctx.strokeStyle = '#575279'; ctx.lineWidth = u * 0.026; ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = u * 0.008;
    ctx.beginPath(); ctx.moveTo(0, -len * 0.45); ctx.lineTo(-rx * 0.5, -len - ry * 0.3); ctx.moveTo(0, -len * 0.45); ctx.lineTo(rx * 0.5, -len - ry * 0.3); ctx.stroke();
    ctx.translate(0, -len - ry);
    ctx.strokeStyle = hexA(PAL.line, 0.35); ctx.lineWidth = 1;   // strings
    ctx.beginPath();
    for (let i = -4; i <= 4; i++) { const u = i / 5, v = Math.sqrt(1 - u * u); ctx.moveTo(u * rx, -v * ry); ctx.lineTo(u * rx, v * ry); ctx.moveTo(-v * rx, u * ry); ctx.lineTo(v * rx, u * ry); }
    ctx.stroke();
    ctx.shadowColor = col; ctx.shadowBlur = r.quality ? u * 0.03 : 0;
    ctx.strokeStyle = col; ctx.lineWidth = u * 0.014;   // frame
    ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  function render(r, g, human, info, land) {
    const now = performance.now();
    const dt = r.lastT ? Math.min(0.1, (now - r.lastT) / 1000) : 0;
    r.lastT = now;
    r.human = human;
    updateCamera(r, g, human, dt);
    // the ball cam is drawn as the chase view, without the aiming guides
    const view = r.view;
    if (ballCamOn(r)) { r.view = 'chase'; info = null; land = null; }
    try { draw(r, g, human, info, land, now, dt); } finally { r.view = view; }
  }
  function draw(r, g, human, info, land, now, dt) {

    // (3D that came after play had started on the flat court waits for the
    // match to end, so the view never changes under a point)
    if (r.lateGo && !g.control.some((k) => k !== 'cpu')) { r.lateGo(); r.lateGo = null; }
    const ctx = r.ctx;
    ctx.setTransform(r.dpr, 0, 0, r.dpr, 0, 0);
    const d3 = r.want3d && r.three && r.three.ready && r.three.loaded() ? r.three : null;
    const pen = d3 || loading3d(r) ? null : flatPen(r);
    show(r, d3 ? '3d' : pen ? 'pen' : '');
    // the ball bounces off the cars and walls of the roof in view
    const lot = d3 ? d3 : CT.scene2d;
    if (r.lot !== lot && lot && lot.scenery) { r.lot = lot; CT.setScenery(lot.scenery()); }
    let out = ctx;
    if (d3 && r.calib) {
      // Auto graphics is testing the finished 3D view (watchFrameRate): it
      // is drawn as in play, with the loading sky over it on the guides'
      // canvas, so its cost is timed but it isn't seen until the level is set
      d3.draw(r, g, human, now);
      out = r.ov.getContext('2d');
      out.setTransform(r.dpr, 0, 0, r.dpr, 0, 0);
      drawLoading(out, r, now);
    }
    else if (loading3d(r)) {
      // the 3D theme is still loading: a plain sky, not the flat theme
      // or the 3D view's stand-in scenery (render3d.js `complete`); the 3D
      // view draws out of sight meanwhile once it can, to build its shaders
      if (r.three && r.three.ready) r.three.draw(r, g, human, now);
      drawLoading(ctx, r, now);
    }
    else if (d3) {
      // 3D (three.js, js/render3d.js): the world is drawn on its own WebGL
      // canvas, over this one, from the same camera, and the touch guides
      // on a clear canvas over that (input still goes to this canvas)
      d3.draw(r, g, human, now);
      out = r.ov.getContext('2d');
      out.setTransform(1, 0, 0, 1, 0, 0);
      out.clearRect(0, 0, r.ov.width, r.ov.height);
      out.setTransform(r.dpr, 0, 0, r.dpr, 0, 0);
      drawOverlay(out, r, g, human, info, land);
    } else if (pen) {
      out = pen;
      pen.begin();
      pen.setTransform(r.dpr, 0, 0, r.dpr, 0, 0);
      drawScene(pen, r, g, human, info, land);
    } else drawScene(ctx, r, g, human, info, land);
    if (SHOW_FPS) drawFps(out, r, dt, d3);
    if (pen) pen.end();
    watchFrameRate(r, dt, (performance.now() - now) / 1000, g);
  }

  // true while the loading sky covers the court (main.js holds the match
  // and ignores touches meanwhile, as nothing of it can be seen)
  function loading3d(r) {
    return !!r.want3d && !r.threeFailed && !r.late && !(r.three && r.three.ready && r.three.loaded() && !r.calib);
  }

  // what shows while the 3D theme loads: its sky's colours (Concrete 3D is
  // played by day, Rain 3D at night) and a thin
  // bar along the horizon that fills as the files come in
  function drawLoading(ctx, r, now) {
    const W = r.W, H = r.H, hz = H * 0.62;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    const cols = r.wet ? ['#02030a', '#0a0d26', '#2b1645', '#07070b'] : ['#1d3f6b', '#4f7596', '#a08468', '#2b2724'];
    [0, 0.5, 0.62, 1].forEach((at, i) => sky.addColorStop(at, cols[i]));
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    const p = r.three && r.three.ready ? r.three.progress() : 0;
    const bw = Math.min(220, W * 0.5), x = (W - bw) / 2;
    ctx.fillStyle = r.wet ? 'rgba(255,255,255,0.12)' : 'rgba(20,24,40,0.45)'; ctx.fillRect(x, hz, bw, 2);
    // (creeps on a little while a file is on its way, so it never looks stuck)
    const shown = r.loadShown = Math.max(r.loadShown || 0, Math.min(p + 0.15, (r.loadShown || 0) + 0.002), p);
    ctx.fillStyle = '#7ef9ff'; ctx.fillRect(x, hz, bw * Math.min(1, shown), 2);
    ctx.font = '600 11px Tektur, sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = r.wet ? `rgba(200,220,255,${0.45 + 0.2 * Math.sin(now / 300)})` : `rgba(255,255,255,${0.8 + 0.2 * Math.sin(now / 300)})`;
    ctx.fillText(r.calib && p >= 1 ? 'TUNING THE GRAPHICS' : 'LOADING THE ROOFTOP', W / 2, hz - 10);
  }

  // ?fps: frames a second (averaged over the last second) at the bottom, in
  // the middle, clear of a phone's curved corners (Rahul, 2026-12-24). The
  // hints and shot notes there move up to make room (index.html --fps)
  // ?prof: the 3D theme's draw calls, triangles, textures and glow setting too
  const SHOW_PROF = /[?&]prof\b/.test(location.search);
  const SHOW_FPS = SHOW_PROF || /[?&]fps\b/.test(location.search);
  if (SHOW_FPS) document.documentElement.style.setProperty('--fps', SHOW_PROF ? '82px' : '26px');
  function drawFps(ctx, r, dt, d3) {
    const f = r.fps || (r.fps = { n: 0, t: 0, v: 0 });
    f.n++; f.t += dt;
    if (f.t >= 1) { f.v = f.n / f.t; f.n = 0; f.t = 0; }
    ctx.save();
    ctx.font = '700 13px sans-serif'; ctx.fillStyle = 'rgba(0,0,0,0.6)';
    const words = `${f.v.toFixed(0)} fps${d3 ? ' 3D' : ''} x${+(d3 ? d3.stats().dpr : r.dpr).toFixed(2)}  ${r.auto ? 'Auto: ' : ''}${r.max ? 'Max' : ['Smooth', 'Balanced', 'Sharp'][r.quality]}${d3 && r.chars3d ? (r.lampShadows ? ' + shadows' : ', no shadows') : ''}`;
    const mid = r.W / 2, w = ctx.measureText(words).width + 16, y = r.H - 30;
    ctx.textAlign = 'center';
    ctx.fillRect(mid - w / 2, y, w, 20);
    ctx.fillStyle = '#e4ff4a';
    ctx.fillText(words, mid, y + 15);
    if (d3 && SHOW_PROF) {
      const s = d3.stats();
      const lines = [`${s.calls} draws  ${(s.tris / 1000).toFixed(0)}k tris`, `${s.tex} textures  ${s.geo} meshes`, `${s.glow}  bake ${s.bake}`];
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(mid - 85, y - 4 - lines.length * 17, 170, lines.length * 17 + 2);
      ctx.fillStyle = '#e4ff4a';
      lines.forEach((t, i) => ctx.fillText(t, mid, y - 8 - (lines.length - 1 - i) * 17));
    }
    ctx.restore();
  }

  const CAR = 0, LAMP = 1, PLAYER = 2, NET = 3, BALL = 4, PROP = 5;
  const scene = [];
  let sceneN = 0;
  function sceneItem(d, kind, o) {
    const it = scene[sceneN] || (scene[sceneN] = { d: 0, kind: 0, o: null });
    it.d = d; it.kind = kind; it.o = o;
    sceneN++;
  }

  // Bounce marks are only drawn inside the yellow parking lines and short of
  // the cars behind the baselines: further out they would show through the
  // parked cars in front of them.
  const onCourtArea = (m) => Math.abs(m.x) < COURT.PARK && m.y > -16 && m.y < LOT_EDGE - 0.3;

  // Over the 3D view: what drawScene draws on the court that isn't scenery.
  function drawOverlay(ctx, r, g, human, info, land) {
    for (const m of g.marks) {
      if (!onCourtArea(m)) continue;
      ctx.strokeStyle = `rgba(228,255,74,${(1 - m.age / 1.2) * 0.8})`;
      ctx.lineWidth = 1.5;
      if (groundEllipse(ctx, r, m.x, m.y, 0.12 + m.age * 0.5)) ctx.stroke();
    }
    drawGuides(ctx, r, g, human, info, land);
    if (r.view === 'first') {
      drawRacketView(ctx, r, g, g.players[human]);
      if (!r.noRing) drawTimingRing(ctx, r, g, info);
    }
  }

  function drawScene(ctx, r, g, human, info, land) {
    const S = CT.scene2d;
    S.drawSky(ctx, r);
    drawBillboard(ctx, r);
    S.drawLot(ctx, r);
    S.drawCourt(ctx, r);

    for (const m of g.marks) {
      if (!onCourtArea(m)) continue;
      ctx.strokeStyle = `rgba(228,255,74,${(1 - m.age / 1.2) * 0.8})`;
      ctx.lineWidth = 1.5;
      if (groundEllipse(ctx, r, m.x, m.y, 0.12 + m.age * 0.5)) ctx.stroke();
    }
    drawGuides(ctx, r, g, human, info, land);

    // everything that stands up, sorted far to near along the view direction
    const c = r.cam;
    const depth = (x, y) => (x - c.x) * c.F.x + (y - c.y) * c.F.y;
    // (the list and its entries are reused from frame to frame)
    sceneN = 0;
    for (const car of CARS) sceneItem(depth(car.x, car.y), CAR, car);
    for (const lamp of LAMPS) sceneItem(depth(lamp[0], lamp[1]), LAMP, lamp);
    for (const t of S.THINGS) sceneItem(depth(t.x, t.y), PROP, t);
    for (const p of g.players) {
      if (r.view === 'first' && p.side === human) continue;   // you are the camera
      sceneItem(depth(p.x, p.y), PLAYER, p);
    }
    sceneItem(depth(0, 0), NET, null);
    if (g.ball.active) sceneItem(depth(g.ball.pos.x, g.ball.pos.y) - 0.01, BALL, null);
    // far to near; ties keep the order they were added in
    for (let i = 1; i < sceneN; i++) {
      const it = scene[i];
      let k = i - 1;
      while (k >= 0 && scene[k].d < it.d) { scene[k + 1] = scene[k]; k--; }
      scene[k + 1] = it;
    }
    for (let i = 0; i < sceneN; i++) {
      const it = scene[i], o = it.o;
      if (it.kind === CAR) S.drawCar(ctx, r, o);
      else if (it.kind === LAMP) S.drawLamp(ctx, r, o);
      else if (it.kind === PROP) S.drawProp(ctx, r, o);
      else if (it.kind === PLAYER) drawPlayer(ctx, r, g, o);
      else if (it.kind === NET) S.drawNet(ctx, r);
      else drawBall(ctx, r, g);
      it.o = null;
    }
    if (r.view === 'first') {
      drawRacketView(ctx, r, g, g.players[human]);
      if (!r.noRing) drawTimingRing(ctx, r, g, info);
    }
  }

  CT.createRenderer = createRenderer;
  CT.resizeRenderer = resize;
  CT.refreshRenderer = refresh;
  CT.loading3d = loading3d;
  CT.setView = setView;
  CT.setQuality = setQuality;
  CT.watchFrameRate = watchFrameRate;
  CT.setTheme = setTheme;
  CT.setBall = setBall;
  CT.stormEvent = stormEvent;
  CT.CALM = CALM;
  CT.renderGame = render;
  CT.impact = impact;
  CT.ballCam = ballCam;
  CT.ballCamOn = ballCamOn;
  CT.trailHeat = trailHeat;
  CT.trailWidth = trailWidth;
  // for js/render3d.js, js/scene2d.js and js/people2d.js
  CT.R2D = { COURT, PAL, LAMPS, CARS, BOARD, BOARD_TEX, NEXT_DROP, LOT_EDGE, LOT_BACK, STALL_IN, STALL_OUT, STALL_W, SPRITE_SCALE,
    hash, hexA, proj, sizeAt, toCam, addShape, addGroundQuad, segment, glowSprite, playerPose, boardSource, inkBall, BALL_LOOK };
  CT.showBillboard = showBillboard;
  CT.BOARD_ANIMS = Object.keys(BOARD_ANIMS);
  CT.drawBoardAnim = (id, ctx, r, age, data) => BOARD_ANIMS[id](ctx, r, age, data);
  CT.showOpponent = showOpponent;
  CT.showLineCall = showLineCall;
  CT.ballShadow = ballShadow;
  CT.ballSize = ballSize;
  CT.showPing = showPing;
  CT.showScore = showScore;
  CT.setGuides = setGuides;
  CT.unproject = unproject;
  CT.project = proj;
})();
