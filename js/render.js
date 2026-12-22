// Renderer with two views: a raised chase camera behind the bottom player that
// follows them across the baseline and turns towards the ball, or a
// first-person view from the player's eyes. Plus the rooftop parking lot,
// court, net, players, ball and touch guides. In Cardboard VR (`r.vr`) the
// first-person view is drawn twice, once per eye, and turns with your head.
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
      vr: null,        // Cardboard VR: { yaw, pitch, roll (the head), fov (degrees across one eye), lens (mm between the lenses), gfx, charge, prompt, sub }
      cam: { x: 0, y: -20, z: 6.4, lx: 0, ly: 0, lz: 0, f: 500, cx: 0, cy: 0, yaw: 0, pitch: 0, ready: false },
      W: 0, H: 0, dpr: 1, top: 92, bottom: 24, hudBottom: 0,
      sky: document.createElement('canvas'),
      glow: {},
      quality: AUTO_START,
      auto: true,      // false once the player picks a Graphics level (setQuality)
      frames: [],
      tried: [],       // quality levels whose trial step down didn't help (watchFrameRate)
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
    if (r.W) buildSky(r);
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

  // Clip a world polygon against the near plane and trace it as a path.
  function tracePoly(ctx, r, pts) {
    ctx.beginPath();
    return addPoly(ctx, r, pts);
  }

  // Same, added to the current path (to fill many shapes in one go).
  // The court's lines alone are a few hundred of these a frame, so the
  // corners go through fixed scratch arrays rather than new objects.
  const polyX = [], polyY = [], polyZ = [], outX = [], outY = [];
  function camPoint(c, i, x, y, z) {
    const dx = x - c.x, dy = y - c.y, dz = z - c.z;
    polyX[i] = dx * c.R.x + dy * c.R.y;
    polyY[i] = dx * c.U.x + dy * c.U.y + dz * c.U.z;
    polyZ[i] = dx * c.F.x + dy * c.F.y + dz * c.F.z;
  }
  // clip the n scratch corners against the near plane and add them to the path
  function clipToPath(ctx, c, n) {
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
    ctx.moveTo(outX[0], outY[0]);
    for (let i = 1; i < m; i++) ctx.lineTo(outX[i], outY[i]);
    ctx.closePath();
    return true;
  }
  function addPoly(ctx, r, pts) {
    const c = r.cam, n = pts.length;
    for (let i = 0; i < n; i++) { const p = pts[i]; camPoint(c, i, p[0], p[1], p[2] || 0); }
    return clipToPath(ctx, c, n);
  }
  // a four-cornered patch of ground, corners given as plain numbers
  function addGroundQuad(ctx, r, x0, y0, x1, y1, x2, y2, x3, y3) {
    const c = r.cam;
    camPoint(c, 0, x0, y0, 0); camPoint(c, 1, x1, y1, 0); camPoint(c, 2, x2, y2, 0); camPoint(c, 3, x3, y3, 0);
    return clipToPath(ctx, c, 4);
  }

  function fillPoly(ctx, r, pts, style) {
    if (tracePoly(ctx, r, pts)) { ctx.fillStyle = style; ctx.fill(); }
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

  // Add a clipped segment to the current path (stroke later, in one go).
  function pathSeg(ctx, r, a, b) {
    const s = segment(r, a, b);
    if (s) { ctx.moveTo(s[0].x, s[0].y); ctx.lineTo(s[1].x, s[1].y); }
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
    if (r.vr) { r.fx = null; updateHead(r, g, human, dt); return; }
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
  // behind the ball. Not in VR (any move you didn't make yourself is a
  // lurch), nor with the phone's reduce-motion setting.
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
    if (CALM || r.vr) return;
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

  // VR: the eyes ride with the player as in first person, but only your
  // head turns them, never the game. No step back on the serve either: in a
  // headset any move you didn't make yourself is a lurch.
  function updateHead(r, g, human, dt) {
    const c = r.cam, p = g.players[human], v = r.vr;
    const tx = p.x, ty = p.y - p.fwd * EYE.back;
    const kp = c.ready ? 1 - Math.exp(-dt * EYE.follow) : 1;
    c.x += (tx - c.x) * kp; c.y += (ty - c.y) * kp; c.z = EYE.height;
    const yaw = (p.fwd > 0 ? 0 : Math.PI) + v.yaw, pitch = CT.clamp(v.pitch, -1.5, 1.5);
    c.lx = c.x + Math.sin(yaw) * Math.cos(pitch) * 10;
    c.ly = c.y + Math.cos(yaw) * Math.cos(pitch) * 10;
    c.lz = c.z + Math.sin(pitch) * 10;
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

  // Turn VR on (settings { fov, lens, gfx }) or off (null). gfx is the
  // quality level (0 smooth, 1 balanced, 2 sharp) or 'auto': start sharp
  // and step down while drawing both eyes is too slow (drawStereo). Call
  // resizeRenderer after.
  function setVR(r, opts) {
    if (opts) {
      if (!r.vr) {
        r.qualityWas = r.quality;
        r.vr = { yaw: 0, pitch: 0, roll: 0, charge: 0, prompt: '', sub: '' };
      }
      Object.assign(r.vr, opts);
      r.quality = r.vr.gfx === 'auto' ? 2 : r.vr.gfx;
      r.vrHalf = false; r.vrWork = []; r.vr3dWatch = null; r.vr3dSlow = false;
    } else if (r.vr) { r.vr = null; r.quality = r.qualityWas; }
    r.cam.ready = false;
  }

  function resize(r, W, H, top, bottom, hudBottom) {
    r.hudBottom = hudBottom || 0;
    r.args = [W, H, top, bottom, hudBottom];
    // Max draws every screen pixel (up to 3 per CSS pixel); the others draw
    // fewer and let the browser stretch the picture, which softens the edges
    r.dpr = Math.min(r.max && r.quality === 2 && !r.vr ? 3 : DPR_CAP[r.quality], window.devicePixelRatio || 1);
    r.glow = {};
    r.W = W; r.H = H; r.top = top; r.bottom = bottom;
    r.canvas.width = Math.round(W * r.dpr); r.canvas.height = Math.round(H * r.dpr);
    r.canvas.style.width = W + 'px'; r.canvas.style.height = H + 'px';
    const c = r.cam;
    // wide enough to see the far court on a narrow phone, not fisheye on a laptop
    c.f = Math.min((W / 2) / Math.tan((21 * Math.PI) / 180), (H / 2) / Math.tan((30 * Math.PI) / 180));
    c.cx = W / 2;
    c.cy = top + (H - top - bottom) * 0.5;
    if (r.vr) {
      // each eye gets half the screen (r.W is one eye from here on), as wide
      // as the headset's lenses show, centred under its lens
      r.W = W / 2;
      c.f = (r.W / 2) / Math.tan((r.vr.fov * Math.PI) / 360);
      r.lensX = CT.clamp((r.vr.lens / 2) / MM_PER_PX, r.W * 0.3, r.W * 0.7);
      c.cx = r.W / 2;
      c.cy = H / 2;
    }
    c.ready = false;
    buildSky(r);
    if (r.three && r.three.ready) {
      r.three.resize(r);
      r.ov.width = r.canvas.width; r.ov.height = r.canvas.height;
      r.ov.style.width = W + 'px'; r.ov.style.height = H + 'px';
    }
  }

  // phones with few cores or little memory start one level down
  const AUTO_START = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 3 ? 1 : 2;

  // Phone screens show about this many millimetres per CSS pixel; it places
  // each eye's view under its lens.
  const MM_PER_PX = 0.17;
  // metres between the two eyes
  const IPD = 0.064;

  // Pick the graphics level (0 smooth, 1 balanced, 2 sharp, 'max') or 'auto'.
  // Max is Sharp drawn at the screen's full resolution (crisp, anti-aliased
  // edges, about 3x the pixels on a 2.6x phone); Auto never picks it.
  // Auto works its level out before play (autoBegin, watchFrameRate).
  // In VR the VR graphics setting applies instead, and this one comes back
  // after it. Call resizeRenderer after.
  function setQuality(r, level) {
    r.auto = level === 'auto';
    r.max = level === 'max';
    r.calib = null; r.want = null;
    if (r.auto) { autoBegin(r); return; }
    const q = r.max ? 2 : level;
    if (r.vr) r.qualityWas = q; else r.quality = q;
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
  function autoSlot(r) {
    const s = window.screen || {}, a = s.width || 0, b = s.height || 0;
    // (3D players cost more than the flat cards, so they're tested apart)
    return `${r.want3d ? (r.wet ? 'rain' : '3d') + (r.chars3d ? '+3dp' : '') : 'flat'} ${Math.min(a, b)}x${Math.max(a, b)}@${window.devicePixelRatio || 1}`;
  }
  function autoSaved(r) {
    if (AUTO_RETEST) return null;
    try {
      const v = (JSON.parse(localStorage.getItem(AUTO_KEY)) || {})[autoSlot(r)];
      if (v && [0, 1, 2].includes(v.q) && Date.now() - v.at < AUTO_DAYS * 864e5) return v.q;
    } catch (e) { /* storage is optional */ }
    return null;
  }
  function autoSave(r, q = r.quality) {
    try {
      const all = JSON.parse(localStorage.getItem(AUTO_KEY)) || {};
      all[autoSlot(r)] = { q, at: Date.now() };
      localStorage.setItem(AUTO_KEY, JSON.stringify(all));
    } catch (e) { /* storage is optional */ }
  }
  // (Re)start Auto for the look now chosen: the remembered level, or a test
  // starting from AUTO_START.
  function autoBegin(r) {
    const saved = autoSaved(r);
    const q = saved == null ? AUTO_START : saved;
    if (r.vr) r.qualityWas = q; else r.quality = q;
    r.frames.length = 0; r.tried = []; r.trial = null; r.want = null;
    r.autoSlot = autoSlot(r);
    r.calib = saved == null ? { skip: CAL_SKIP, from: null, gap: 0, t0: 0, from0: 0, w0: 0, n: 0 } : null;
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
      if (r.quality !== was && r.args && !r.vr) resize(r, ...r.args);
    }
    if (r.want3d) load3d(r);
  }

  // Rain 3D's storm, driven by the play (Rahul, 2026-11-24). A match starts
  // under clear stars; each winner or ace adds cloud and brings a lightning
  // strike just after the point, and every point lets a little cloud drift
  // away, so a run of errors clears the sky again. The rain holds off until
  // the first strike. `near` (0-1): how
  // emphatic the shot was, so how close the strike. Returns the strike's
  // distance in metres (for the thunder's delay), or 0.
  function stormEvent(r, kind, near) {
    const s = r.storm || (r.storm = { clouds: 0, cover: 0, strikes: [], n: 0, rain: 1, pour: 1 });
    // ('reset': a new match; near is 1 when it rains from the start, as behind the menu)
    if (kind === 'reset') { s.clouds = 0; s.cover = 0; s.strikes.length = 0; s.rain = s.pour = near ? 1 : 0; s.rainFrom = 0; return 0; }
    s.clouds = Math.max(0, s.clouds - 0.08);
    if (kind !== 'strike') return 0;
    s.clouds = Math.min(1, s.clouds + 0.3);
    const dist = 700 - 550 * Math.max(0, Math.min(1, near));
    // the first winner brings the rain, once its thunder has rolled in
    // (render3d.js starts it at rainFrom; main.js the rain's sound)
    if (!s.rain && !s.rainFrom) s.rainFrom = performance.now() / 1000 + 0.12 + dist / 343 + 1.5;
    s.strikes.push({ at: performance.now() / 1000 + 0.12, dist, n: s.n++ });
    return dist;
  }

  // Settings' Ball: 'neon' (glowing, with a bright tail) or 'real' (felt, a seam, no glow)
  function setBall(r, look) { r.realBall = look === 'real'; }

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

  function show3d(r, on) {
    if (!r.ov || r.shown3d === on) return;
    r.shown3d = on;
    r.three.canvas.style.display = r.ov.style.display = on ? 'block' : 'none';
    // the flat canvas still takes the touches, but hidden under the 3D one it
    // needn't be blended into every frame (fully clear layers are skipped)
    r.canvas.style.opacity = on ? '0' : '';
  }

  // Quality levels, highest first. A phone that can't keep up steps down:
  // fewer pixels, no lamp pools, no glow blur on the players.
  const DPR_CAP = [1, 1.25, 1.5];

  // Auto graphics' test (r.calib, before play; see autoBegin): skip
  // CAL_SKIP frames after each change (shaders and buffers being built),
  // then time CAL_N. Slower than CAL_SLOW (~45 fps) steps a level down and
  // times again. If a step down didn't speed things up, the screen itself
  // is what's slow (an iPhone in Low Power Mode shows 30 frames a second),
  // so the level above comes back. A test that can't finish in CAL_MAX
  // seconds keeps what it has, without remembering it.
  //
  // (Frame times, not drawing times, decide: Chrome on Android just records
  // our drawing calls, and its GPU does the real drawing afterwards, so a
  // struggling phone there looks quick if you only time the calls.)
  const CAL_SKIP = 20, CAL_N = 40, CAL_SLOW = 0.022, CAL_MAX = 8;
  // After the test, frames are averaged over WATCH_N (3 s): slower than ~22
  // fps, or ~33 fps while drawing takes most of a frame, steps down for
  // good; slower than ~36 fps gets a trial step down that's kept only if
  // the frame rate rises. In a match a step waits for the point to end.
  const WATCH_N = 180;

  function autoStep(r, q) {
    r.quality = q;
    r.frames.length = 0;
    if (r.args) resize(r, ...r.args);
  }

  function autoSettle(r) {
    r.calib = null;
    autoSave(r);
  }

  function watchFrameRate(r, dt, work, g) {
    if (!r.auto || !dt || r.vr) return;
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
      if (now - c.t0 > CAL_MAX) { r.calib = null; return; }
      // Frames are timed by the clock between their ends (not the capped dt),
      // and skipping and timing stop early after 0.4 s and 1 s, so a very
      // slow phone, a few frames a second, still gets through every level.
      if (!c.from0) c.from0 = now;
      if (c.skip > 0 && now - c.from0 < 0.4) { c.skip--; return; }
      if (c.skip >= 0) { c.skip = -1; c.w0 = now; c.n = 0; return; }   // the timing starts at the end of this frame
      c.n++;
      if (c.n < CAL_N && !(c.n >= 2 && now - c.w0 > 1)) return;
      const gap = (now - c.w0) / c.n;
      if (c.from != null && gap > c.gap * 0.85) { autoStep(r, c.from); autoSettle(r); return; }
      if (gap > CAL_SLOW && r.quality > 0) {
        c.from = r.quality; c.gap = gap; c.skip = CAL_SKIP; c.from0 = 0;
        autoStep(r, r.quality - 1);
        return;
      }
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
    if (r.quality === 0 && !r.trial) return;
    r.frames.push([dt, work]);
    if (r.frames.length < WATCH_N) return;
    const avg = (i) => r.frames.reduce((a, f) => a + f[i], 0) / r.frames.length;
    const gap = avg(0), busy = avg(1);
    r.frames.length = 0;
    const go = (q) => { if (rally) r.want = q; else autoStep(r, q); };
    const t = r.trial;
    if (t) {
      r.trial = null;
      if (gap < t.gap * 0.85) { autoSave(r, t.from - 1); return; }   // it helped: keep the lighter look
      r.tried.push(t.from);
      go(t.from);
      return;
    }
    if ((gap > 0.03 && busy > 0.012) || gap > 0.045) { const q = r.quality - 1; go(q); autoSave(r, q); return; }
    if (gap > 0.028 && !r.tried.includes(r.quality)) {
      r.trial = { from: r.quality, gap };
      go(r.quality - 1);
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

  function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16);
    const f = (v) => Math.max(0, Math.min(255, Math.round(v + (k > 0 ? (255 - v) * k : v * k))));
    return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }

  // ---------------- sky and skyline ----------------
  // Sky, stars, moon and skyline are painted once into a strip three screens
  // wide; each frame just copies the visible slice as the camera turns.
  function buildSky(r) {
    const cv = r.sky;
    const W = r.W, sw = Math.round(W * 3);
    const c = r.cam;
    // where the horizon sits for the camera's usual pitch
    // (built tall enough for the first-person view, whose horizon sits lower)
    const hz = Math.min(r.H, Math.max(c.cy - c.f * (CAM.height / (CAM.back + CAM.lookAhead)), c.cy + c.f * 0.3));
    const stripH = Math.max(120, r.H * 0.3), base = stripH * 0.72;
    const H = Math.round(hz + stripH - base);
    cv.width = Math.round(sw * r.dpr); cv.height = Math.round(H * r.dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(r.dpr, 0, 0, r.dpr, 0, 0);
    const sky = ctx.createLinearGradient(0, hz - r.H * 0.6, 0, hz);
    sky.addColorStop(0, '#02030a');
    sky.addColorStop(0.6, '#0a0d26');
    sky.addColorStop(0.9, '#2b1645');
    sky.addColorStop(1, '#4a1d4f');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, sw, H);
    for (let i = 0; i < 800; i++) {
      const x = hash(i * 1.7) * sw;
      const y = hz - 12 - hash(i * 2.3 + 9) * Math.max(40, hz - 12);
      if (y < 0) continue;
      ctx.fillStyle = `rgba(230,235,255,${0.25 + hash(i * 5.1) * 0.7})`;
      ctx.fillRect(x, y, hash(i * 7.7) > 0.93 ? 1.6 : 0.9, hash(i * 7.7) > 0.93 ? 1.6 : 0.9);
    }
    const mr = Math.max(8, Math.min(W, r.H) * 0.025);
    const mx = W * 1.78;
    const my = hz - Math.max(60, r.H * 0.17);
    const halo = ctx.createRadialGradient(mx, my, mr * 0.5, mx, my, mr * 5);
    halo.addColorStop(0, 'rgba(210,220,255,0.28)');
    halo.addColorStop(1, 'rgba(210,220,255,0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(mx, my, mr * 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e8ecff';
    ctx.beginPath(); ctx.arc(mx, my, mr, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(160,170,210,0.35)';
    ctx.beginPath(); ctx.arc(mx - mr * 0.3, my - mr * 0.2, mr * 0.25, 0, Math.PI * 2); ctx.fill();
    // the city, its base just below the horizon
    ctx.translate(0, hz - base);
    const haze = ctx.createLinearGradient(0, base - 30, 0, stripH);
    haze.addColorStop(0, 'rgba(74,29,79,0)');
    haze.addColorStop(1, 'rgba(74,29,79,0.9)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, base - 30, sw, stripH - base + 30);
    for (let layer = 0; layer < 2; layer++) {
      const n = 60;
      for (let i = 0; i < n; i++) {
        const bw = (sw / n) * (1.1 + hash(i + layer * 50) * 1.3);
        const bx = (i / n) * sw - bw * 0.3 + layer * 11;
        const bh = base * (layer ? 0.18 + hash(i * 3 + 1) * 0.25 : 0.25 + hash(i * 3) * 0.55);
        const top = base - bh;
        ctx.fillStyle = layer ? '#120c26' : '#0b0819';
        ctx.fillRect(bx, top, bw, stripH - top);
        for (let wy = top + 5; wy < stripH - 3; wy += 6) {
          for (let wx = bx + 3; wx < bx + bw - 3; wx += 5) {
            const h = hash(wx * 0.37 + wy * 1.91 + layer);
            if (h > 0.87) {
              ctx.fillStyle = h > 0.975 ? 'rgba(255,63,180,0.8)' : h > 0.94 ? 'rgba(37,217,255,0.6)' : 'rgba(255,200,120,0.4)';
              ctx.fillRect(wx, wy, 1.6, 2.4);
            }
          }
        }
        if (!layer && hash(i * 9.3) > 0.7) {
          ctx.fillStyle = 'rgba(255,60,60,0.9)';
          ctx.fillRect(bx + bw / 2 - 1, top - 4, 2, 2);
        }
      }
    }
    r.skyW = sw; r.skyH = H; r.skyHz = hz;
  }

  function drawSky(ctx, r) {
    const c = r.cam;
    const horizon = c.cy + c.f * Math.tan(c.pitch);   // screen y of the horizon
    const oy = horizon - r.skyHz;
    if (oy > 0) { ctx.fillStyle = '#02030a'; ctx.fillRect(0, 0, r.W, oy + 1); }
    if (oy + r.skyH < r.H) { ctx.fillStyle = '#15161e'; ctx.fillRect(0, oy + r.skyH - 1, r.W, r.H); }
    // (the sky is far away, so in VR both eyes see it at the same place around their centre)
    const sw = r.skyW, pan = -c.yaw * c.f + c.cx - r.W / 2;
    let ox = ((pan - r.W) % sw + sw) % sw - sw;
    for (; ox < r.W; ox += sw) ctx.drawImage(r.sky, ox, oy, sw, r.skyH);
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
    // in zen mode the score stands in for the tag, with a slow ping under it
    const s = r.score;
    if (s) return { score: true, text: s.text, label: s.label, server: s.server, ping: p, color: PAL.ball, from: Math.max(s.from, p ? p.from : 0, b ? b.until : 0) };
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
    Promise.all(['900 20px Tektur', '700 20px Tektur', '600 20px "Chakra Petch"'].map((f) => document.fonts.load(f)))
      .then(() => { fontLoaded = 1; }, () => { fontLoaded = 1; });
  } else fontLoaded = 1;
  function fontReady() { return fontLoaded; }

  // the billboard's canvases live in ordinary memory, not on the graphics
  // chip, which a phone can wipe while another app has the screen (the 3D
  // view sends them to the chip as textures anyway)
  const KEEP = { willReadFrequently: true };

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
    ctx.fillStyle = led ? '#050506' : 'rgba(8,6,22,0.82)';
    ctx.fillRect(0, 0, W, H);
    if (!led) {
      ctx.strokeStyle = '#ff3fb4'; ctx.lineWidth = 6;
      ctx.shadowColor = '#ff3fb4'; ctx.shadowBlur = 14;
      ctx.strokeRect(8, 8, W - 16, H - 16);
    }
    let size = 104;
    ctx.font = `900 ${size}px Tektur, sans-serif`;
    const fit = (W - 70) / ctx.measureText(text).width;
    if (fit < 1) { size = Math.floor(size * fit); ctx.font = `900 ${size}px Tektur, sans-serif`; }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = color; ctx.shadowBlur = led ? 0 : 22;
    ctx.fillStyle = color;
    ctx.fillText(text, W / 2, H / 2 + 4);
    ctx.shadowBlur = 0;
    ctx.fillStyle = led ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.75)';   // hot core of the neon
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
  const PHOTO_SIDE = BOARD_TEX.h - 24;
  function photoStep(now, img) {
    if (!img) return 0;
    const sh = Math.min(img.naturalHeight, img.naturalWidth);
    return Math.round((0.5 - 0.5 * Math.cos(now * 0.5)) * (img.naturalHeight - sh) * PHOTO_SIDE / sh);
  }

  function drawBoardPhoto(ctx, r, now, cur) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h, m = 12, img = cur.photo;
    const led = !!r.want3d;   // (as boardTexture: a real LED sign in the 3D themes)
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = led ? '#050506' : 'rgba(8,6,22,0.88)';
    ctx.fillRect(0, 0, W, H);
    const side = cur.score ? -m : H - 2 * m;
    ctx.strokeStyle = led ? '#1c1d20' : '#ff3fb4'; ctx.lineWidth = 6;
    if (!led) ctx.strokeRect(8, 8, W - 16, H - 16);
    if (!cur.score) {
      const sw = img.naturalWidth, sh = Math.min(img.naturalHeight, sw);
      // an old 32×32 player picture is blown up as crisp pixels; a 96×96 one is smoothed
      ctx.imageSmoothingEnabled = img === BOARD_PHOTO || img.naturalWidth >= 64;
      ctx.drawImage(img, 0, photoStep(now, img) * sh / side, sw, sh, m, m, side, side);
      ctx.imageSmoothingEnabled = true;
      ctx.beginPath(); ctx.moveTo(m + side + 3, 8); ctx.lineTo(m + side + 3, H - 8); ctx.stroke();
    }
    const cx = (m + side + W) / 2, tw = W - side - 60, pl = cur.ping;
    const y = pl ? H * 0.55 : cur.label ? H * 0.64 : H / 2 + 4;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (cur.label) {
      ctx.font = '700 32px Tektur, sans-serif';
      ctx.fillStyle = '#e8f6ff';
      ctx.fillText(cur.label, cx, pl ? H * 0.24 : H * 0.28, tw);
    }
    // the score's ping line, in the ping's colour
    if (pl) {
      ctx.font = '700 22px Tektur, sans-serif';
      ctx.fillStyle = pl.red ? PAL.warn : pl.slow ? '#e4ff4a' : '#25d9ff';
      ctx.fillText((pl.direct ? 'DIRECT PING ' : 'RELAY PING ') + pl.ms + ' MS', cx, H * 0.84, tw);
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
    if (r.quality && !led) { ctx.shadowColor = cur.color; ctx.shadowBlur = 18; }
    ctx.fillText(cur.text, cx, y, tw);
    ctx.shadowBlur = 0;
    ctx.fillStyle = led ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.7)';
    ctx.fillText(cur.text, cx, y, tw);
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
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(8,6,22,0.88)';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath(); ctx.rect(vx, vy, vw, vh); ctx.clip();
    // the court as it looks in the current theme: neon blue, or (Concrete
    // 3D) bare concrete with the worn blue paint and plain white lines
    const con = r.want3d;
    ctx.fillStyle = con ? '#4b4744' : '#08152b'; ctx.fillRect(vx, vy, vw, vh);   // out
    ctx.fillStyle = con ? '#4a5a70' : '#17487f'; rect(callArea(call.box));          // in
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
    ctx.font = `900 ${size}px Tektur, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    if (r.quality) { ctx.shadowColor = color; ctx.shadowBlur = 18; }
    ctx.fillText(text, x, y, maxW);
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(text, x, y, maxW);
  }
  function boardFrame(ctx) {
    const W = BOARD_TEX.w, H = BOARD_TEX.h;
    ctx.clearRect(0, 0, W, H);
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
    boardFrame(ctx);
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
      ctx.fillStyle = 'rgba(37,217,255,0.16)';
      ctx.strokeStyle = '#25d9ff'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.rect(-w / 2, -22, w, 40); ctx.fill(); ctx.stroke();
      neonText(ctx, r, words[i], 0, -1, 34, '#25d9ff', w - 16);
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
    boardFrame(ctx);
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
    for (let i = 0; i < pts.length; i++) {
      const rad = 18 * (1 - i / (pts.length + 4)) + 2;
      ctx.beginPath(); ctx.arc(pts[i][0], pts[i][1], rad, 0, Math.PI * 2);
      ctx.fillStyle = c.main; ctx.fill();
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
    boardFrame(ctx);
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
      const shots = ['FH', 'BH', 'VOL', 'SMASH'], size = 32, gap = 24;
      ctx.font = `900 ${size}px Tektur, sans-serif`;
      const ws = shots.map((s) => ctx.measureText(s).width);
      let x = cx - (ws.reduce((a, b) => a + b, 0) + gap * 3) / 2;
      shots.forEach((s, i) => {
        const lit = age > 0.8 + i * 0.28, mid = x + ws[i] / 2;
        neonText(ctx, r, s, mid, cy - 8, size, lit ? c.glow : 'rgba(236,230,255,0.25)', 200);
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
    boardFrame(ctx);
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
  // 3D themes). A dark box with a few lit windows, only the sides facing us.
  const NEXT_DROP = 2.2, NEXT_H = 60;
  const NEXT_WIN = [];
  for (let i = 0; i < 70; i++) NEXT_WIN.push([hash(i * 3.1 + 0.7), hash(i * 5.3 + 1.9), hash(i * 7.7 + 2.3)]);
  function drawNextDoor(ctx, r, f, ca, sa) {
    const B = BOARD, hw = (B.w + 8) / 2, hd = 7;
    const cx = f * B.x, cy = f * B.y, top = -NEXT_DROP, bot = top - NEXT_H;
    // a corner from (u across the sign, v away from the court)
    const nx = -sa, ny = ca;
    const P = (u, v, z) => proj(r, cx + u * ca + v * nx, cy + u * sa + v * ny, z);
    const quad = (a, b, c, d) => {
      if (a.behind || b.behind || c.behind || d.behind) return false;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath();
      return true;
    };
    const cam = r.cam;
    // the walls: [u0, v0, u1, v1, outward x, outward y]
    const walls = [[-hw, -hd, hw, -hd, -nx, -ny], [hw, -hd, hw, hd, ca, sa], [hw, hd, -hw, hd, nx, ny], [-hw, hd, -hw, -hd, -ca, -sa]];
    ctx.save();
    ctx.lineJoin = 'round';
    walls.forEach(([u0, v0, u1, v1, ox, oy], wi) => {
      const mx = cx + (u0 + u1) / 2 * ca + (v0 + v1) / 2 * nx, my = cy + (u0 + u1) / 2 * sa + (v0 + v1) / 2 * ny;
      if ((cam.x - mx) * ox + (cam.y - my) * oy <= 0) return;   // faces away
      if (!quad(P(u0, v0, top), P(u1, v1, top), P(u1, v1, bot), P(u0, v0, bot))) return;
      ctx.fillStyle = wi % 2 ? '#0f0e19' : '#13121f';
      ctx.fill();
      // a few lit windows in its top floors
      const len = Math.hypot(u1 - u0, v1 - v0);
      for (const [a, b, c] of NEXT_WIN) {
        if (c > 0.22 || (a * 4 + wi) % 1 > 0.6) continue;
        const t = a, z = top - 1.2 - Math.floor(b * 9) * 3;
        const w0 = t - 0.9 / len, w1 = t + 0.9 / len;
        const L = (q, zz) => P(u0 + (u1 - u0) * q, v0 + (v1 - v0) * q, zz);
        if (!quad(L(w0, z), L(w1, z), L(w1, z - 1.3), L(w0, z - 1.3))) continue;
        ctx.fillStyle = c < 0.06 ? 'rgba(159,200,255,0.55)' : 'rgba(255,207,138,0.5)';
        ctx.fill();
      }
    });
    // its roof, with a parapet edge
    if (quad(P(-hw, -hd, top), P(hw, -hd, top), P(hw, hd, top), P(-hw, hd, top))) {
      ctx.fillStyle = '#1e1d2c'; ctx.fill();
      ctx.strokeStyle = '#3d3b55'; ctx.lineWidth = Math.max(1.5, (P(0, 0, top).s || 0) * 0.35); ctx.stroke();
    }
    ctx.restore();
  }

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
    drawNextDoor(ctx, r, f, ca, sa);
    // two legs down to that roof, with a brace between them
    ctx.strokeStyle = '#2a2938'; ctx.lineCap = 'butt';
    for (const u of [0.2, 0.8]) {
      const pb = at(u, -NEXT_DROP), pt = at(u, B.z);
      ctx.lineWidth = Math.max(1.5, (pt.s || 0) * 0.28);
      ctx.beginPath(); ctx.moveTo(pb.x, pb.y); ctx.lineTo(pt.x, pt.y); ctx.stroke();
    }
    const b0 = at(0.2, B.z * 0.45), b1 = at(0.8, B.z * 0.45);
    ctx.lineWidth = Math.max(1, (b0.s || 0) * 0.16);
    ctx.beginPath(); ctx.moveTo(b0.x, b0.y); ctx.lineTo(b1.x, b1.y); ctx.stroke();
    const { src, on } = boardSource(r);
    const W = BOARD_TEX.w, H = BOARD_TEX.h, N = 10, sw = W / N;
    const base = ctx.getTransform();   // (in VR: one eye's half of the screen, turned with your head)
    ctx.save();
    ctx.globalAlpha = on;
    ctx.imageSmoothingQuality = 'high';
    // The sign is turned, so its near end looks taller than its far end.
    // Drawn as thin vertical strips, each mapped from its own corners.
    for (let i = 0; i < N; i++) {
      const a0 = at(i / N, z1), a1 = at((i + 1) / N, z1), b0 = at(i / N, B.z);
      ctx.setTransform(base);
      ctx.transform((a1.x - a0.x) / sw, (a1.y - a0.y) / sw, (b0.x - a0.x) / H, (b0.y - a0.y) / H, a0.x, a0.y);
      ctx.drawImage(src, i * sw, 0, Math.min(sw + 1, W - i * sw), H, 0, 0, Math.min(sw + 1, W - i * sw), H);
    }
    ctx.restore();
  }

  // What the sign shows this frame: its picture (a canvas BOARD_TEX in size,
  // whose `key` changes when it's redrawn, or is null while it's redrawn
  // every frame) and how bright it is (`on`, 0-1: a new word flickers on).
  function boardSource(r) {
    const now = performance.now() / 1000;
    const cur = boardText(r, now);
    // a new word flickers on, then hums
    const age = now - cur.from;
    // (no flicker for someone who has asked their phone for less motion)
    const on = cur.anim ? 1 : age < 0.35 && !CALM ? (Math.floor(age * 24) % 2 ? 0.25 : 1) : 0.88 + 0.12 * Math.sin(now * 3);
    let src;
    if (cur.ad) {
      // a picture that doesn't change: drawn once per ad
      src = r.boardPhotoTex || (r.boardPhotoTex = document.createElement('canvas'));
      if (src.width !== BOARD_TEX.w) { src.width = BOARD_TEX.w; src.height = BOARD_TEX.h; }
      const key = 'ad|' + cur.ad.src;
      if (src.key !== key) { src.key = key; drawBoardAd(src.getContext('2d', KEEP), cur.ad); }
    } else if (cur.photo || cur.score || cur.call !== undefined || cur.anim) {
      src = r.boardPhotoTex || (r.boardPhotoTex = document.createElement('canvas'));
      if (src.width !== BOARD_TEX.w) { src.width = BOARD_TEX.w; src.height = BOARD_TEX.h; }
      // A sign redrawn every frame is slow to show (the browser has to send
      // the new picture to the graphics chip each time), so the score and
      // the photo are kept until something on them changes: the score
      // between points, the photo each time its slide moves on a whole pixel
      // of the sign (about ten times a second). The line-call close-up zooms,
      // so it is drawn every frame.
      const pl = cur.ping, slide = cur.score ? -1 : photoStep(now, cur.photo);
      const key = cur.score || cur.photo ? [slide, cur.photo ? cur.photo.src.length + cur.photo.src.slice(-24) : '', cur.text, cur.label, cur.server, cur.color, pl ? [pl.ms, pl.red, pl.slow, pl.direct].join() : '', r.quality, fontReady(), !!r.want3d].join('|') : null;
      if (key === null || src.key !== key) {
        src.key = key;
        if (cur.photo || cur.score) drawBoardPhoto(src.getContext('2d', KEEP), r, now, cur);
        else if (cur.anim) BOARD_ANIMS[cur.anim](src.getContext('2d', KEEP), r, age, cur.data);
        else drawBoardCall(src.getContext('2d', KEEP), r, cur.call, age);
      }
    } else src = boardTexture(r, cur.text, cur.color);
    return { src, on };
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
  function showScore(r, s) {
    if (!s) { r.score = null; return; }
    const was = r.score;
    if (was && was.text === s.text && was.label === s.label && was.server === s.server) return;
    // flickers on when the points change
    r.score = { ...s, from: was && was.text === s.text ? was.from : performance.now() / 1000 };
  }

  // Zen mode hides the timing rings and the landing X.
  function setZen(r, on) { r.zen = on; }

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

  function drawLot(ctx, r) {
    // asphalt deck
    fillPoly(ctx, r, [[-45, LOT_EDGE], [45, LOT_EDGE], [45, LOT_BACK], [-45, LOT_BACK]], '#15161e');
    // roof edges: a low parapet with strip lights at both ends
    for (const y of [LOT_EDGE, LOT_BACK]) {
      fillPoly(ctx, r, [[-45, y, 1], [45, y, 1], [45, y, 0], [-45, y, 0]], '#1c1b2a');
      ctx.save();
      ctx.strokeStyle = 'rgba(37,217,255,0.85)'; ctx.lineWidth = 1.5;
      strokeSeg(ctx, r, [-45, y, 1], [45, y, 1]);
      ctx.restore();
    }
    // oil stains
    for (let i = 0; i < 14; i++) {
      const x = (hash(i * 13.3) - 0.5) * 22, y = -16 + hash(i * 17.9) * 32;
      if (groundEllipse(ctx, r, x, y, 0.7)) { ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fill(); }
    }
    // parking bays and lane lines
    ctx.strokeStyle = 'rgba(232,230,214,0.5)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const sx of [-1, 1]) {
      for (let y = -19.5; y <= LOT_EDGE - 0.5; y += STALL_W) pathSeg(ctx, r, [sx * STALL_IN, y], [sx * STALL_OUT, y]);
    }
    ctx.stroke();
    ctx.save();
    ctx.strokeStyle = 'rgba(255,200,40,0.45)';
    ctx.setLineDash([10, 10]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const sx of [-1, 1]) pathSeg(ctx, r, [sx * COURT.PARK, LOT_BACK], [sx * COURT.PARK, LOT_EDGE]);
    ctx.stroke();
    ctx.restore();
  }

  function drawCourt(ctx, r) {
    const D = COURT.DW, L = COURT.HL, S = COURT.SW;
    // opaque paint (pre-blended over the asphalt) is much cheaper to fill
    fillPoly(ctx, r, [[-D - 1.2, -L - 2.5], [D + 1.2, -L - 2.5], [D + 1.2, L + 2.5], [-D - 1.2, L + 2.5]], '#17294a');
    fillPoly(ctx, r, [[-S, -L], [S, -L], [S, L], [-S, L]], '#1b3a66');
    const lines = [
      [-D, -L, D, -L], [-D, L, D, L],
      [-D, -L, -D, L], [D, -L, D, L],
      [-S, -L, -S, L], [S, -L, S, L],
      [-S, -COURT.SL, S, -COURT.SL], [-S, COURT.SL, S, COURT.SL],
      [0, -COURT.SL, 0, COURT.SL],
      [0, -L, 0, -L + 0.3], [0, L, 0, L - 0.3],
    ];
    // Glow pass, then the bright core. Each line is a strip painted flat on
    // the court, so it narrows with distance like the court does and stays
    // put as you move or turn. Far away a strip is kept at least a pixel or
    // so wide; long lines are cut into short pieces so that width can change
    // along them. All the pieces of a pass are filled in one go.
    for (const pass of [0, 1]) {
      const half = pass ? 0.04 : 0.15, minPx = pass ? 0.6 : 2;
      const hw = (x, y) => Math.max(half, minPx / sizeAt(r, x, y, 0));
      ctx.beginPath();
      for (const [x1, y1, x2, y2] of lines) {
        const len = Math.hypot(x2 - x1, y2 - y1);
        const nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
        const n = Math.ceil(len / 1.5);
        let ax = x1, ay = y1, aw = hw(ax, ay);
        for (let i = 1; i <= n; i++) {
          const bx = x1 + ((x2 - x1) * i) / n, by = y1 + ((y2 - y1) * i) / n, bw = hw(bx, by);
          addGroundQuad(ctx, r, ax + nx * aw, ay + ny * aw, bx + nx * bw, by + ny * bw, bx - nx * bw, by - ny * bw, ax - nx * aw, ay - ny * aw);
          ax = bx; ay = by; aw = bw;
        }
      }
      ctx.fillStyle = pass ? PAL.line : PAL.lineGlow;
      ctx.fill();
    }
    // pools of lamp light on the asphalt (big blended areas, so top quality only)
    if (r.quality < 2) return;
    ctx.save();
    const cam = r.cam;
    for (const [x, y, col] of LAMPS) {
      const c = proj(r, x * 0.75, y, 0);
      if (c.behind) continue;
      const rad = 6.5 * sizeAt(r, x * 0.75, y, 0);
      const squash = Math.max(0.15, cam.z / Math.hypot(x * 0.75 - cam.x, y - cam.y, cam.z));
      ctx.drawImage(glowSprite(r, col, 0.3), c.x - rad, c.y - rad * squash, rad * 2, rad * 2 * squash);
    }
    ctx.restore();
  }

  function drawNet(ctx, r) {
    const X = COURT.POST_X;
    const pts = [];
    for (let i = 0; i <= 24; i++) { const x = -X + (2 * X * i) / 24; pts.push([x, 0, CT.netHeight(x)]); }
    fillPoly(ctx, r, [[-X, 0, 0], ...pts, [X, 0, 0]], 'rgba(255,63,180,0.09)');
    ctx.strokeStyle = 'rgba(255,120,210,0.3)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let i = 0; i <= 32; i++) {
      const x = -X + (2 * X * i) / 32;
      pathSeg(ctx, r, [x, 0, 0], [x, 0, CT.netHeight(x)]);
    }
    for (let k = 1; k < 5; k++) {
      for (let i = 0; i < 24; i += 4) {
        const a = pts[i], b = pts[Math.min(24, i + 4)];
        pathSeg(ctx, r, [a[0], 0, (a[2] * k) / 5], [b[0], 0, (b[2] * k) / 5]);
      }
    }
    ctx.stroke();
    const w = Math.max(2, 0.07 * sizeAt(r, 0, 0, 1));
    for (const pass of [0, 1]) {
      ctx.strokeStyle = pass ? PAL.net : 'rgba(255,63,180,0.3)';
      ctx.lineWidth = pass ? w : w * 4;
      ctx.beginPath();
      for (let i = 0; i < 24; i++) {
        const sg = segment(r, pts[i], pts[i + 1]);
        if (sg) { ctx.moveTo(sg[0].x, sg[0].y); ctx.lineTo(sg[1].x, sg[1].y); }
      }
      for (const x of [-X, X]) {
        const sg = segment(r, [x, 0, 0], [x, 0, CT.netHeight(x) + 0.05]);
        if (sg) { ctx.moveTo(sg[0].x, sg[0].y); ctx.lineTo(sg[1].x, sg[1].y); }
      }
      ctx.stroke();
    }
  }

  // A parked car as a box, nose towards the court.
  const CAR_PALETTE = ['#2a2f45', '#3b1f3f', '#1d3340', '#40342a', '#262626', '#18203a'];
  for (const car of CARS) {
    const body = CAR_PALETTE[Math.floor(hash(car.k * 3.7 + car.sx) * CAR_PALETTE.length)];
    car.col = {
      body, side: shade(body, -0.25), end: shade(body, -0.1), roof: shade(body, 0.12),
      glow: hash(car.k * 5.1) > 0.5 ? 'rgba(255,63,180,0.16)' : 'rgba(37,217,255,0.14)',
    };
  }
  // A car (with its glow on the ground) fits in a ball this big round its middle.
  const CAR_R = 2.9;

  function drawCar(ctx, r, car) {
    const len = 4.3, wid = 1.8;
    const x0 = car.x - len / 2, x1 = car.x + len / 2, y0 = car.y - wid / 2, y1 = car.y + wid / 2;
    const c = r.cam, col = car.col;
    // skip cars wholly behind you or off the sides of the screen
    const v = toCam(c, car.x, car.y, 0.7);
    if (v.z < -CAR_R) return;
    if (v.z > CAR_R) {
      const p = fromCamToScreen(c, v), rad = 1.3 * CAR_R * p.s;   // (with room for the stretch off to the sides)
      if (p.x + rad < 0 || p.x - rad > r.W || p.y + rad < 0 || p.y - rad > r.H) return;
    }
    if (groundEllipse(ctx, r, car.x, car.y, len / 2 + 0.5)) {
      ctx.fillStyle = col.glow;
      ctx.fill();
    }
    const h1 = 0.75, h2 = 1.4;
    const inner = car.sx > 0 ? x0 : x1;
    const outer = car.sx > 0 ? x1 : x0;
    // the two side faces and the end face that the camera can see
    const nearY = c.y < car.y ? y0 : y1;
    fillPoly(ctx, r, [[x0, nearY, 0.15], [x1, nearY, 0.15], [x1, nearY, h1], [x0, nearY, h1]], col.side);
    const endX = Math.abs(c.x - inner) < Math.abs(c.x - outer) ? inner : outer;
    fillPoly(ctx, r, [[endX, y0, 0.15], [endX, y1, 0.15], [endX, y1, h1], [endX, y0, h1]], col.end);
    fillPoly(ctx, r, [[x0, y0, h1], [x1, y0, h1], [x1, y1, h1], [x0, y1, h1]], col.body);
    const ci0 = car.sx > 0 ? x0 + 1.0 : x0 + 1.3, ci1 = car.sx > 0 ? x1 - 1.3 : x1 - 1.0;
    fillPoly(ctx, r, [[ci0, y0 + 0.15, h1], [ci1, y0 + 0.15, h1], [ci1 - 0.3, y0 + 0.3, h2], [ci0 + 0.3, y0 + 0.3, h2]], 'rgba(120,160,220,0.3)');
    fillPoly(ctx, r, [[ci0 + 0.3, y0 + 0.3, h2], [ci1 - 0.3, y0 + 0.3, h2], [ci1 - 0.3, y1 - 0.3, h2], [ci0 + 0.3, y1 - 0.3, h2]], col.roof);
    ctx.save();
    ctx.fillStyle = 'rgba(255,246,208,0.9)';
    for (const yy of [y0 + 0.3, y1 - 0.3]) {
      const l = proj(r, inner, yy, 0.55);
      if (l.behind) continue;
      ctx.beginPath(); ctx.arc(l.x, l.y, Math.max(1, 0.1 * l.s), 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function drawLamp(ctx, r, lamp) {
    const [x, y, col] = lamp;
    const base = proj(r, x, y, 0);
    ctx.strokeStyle = '#2a2a3a';
    ctx.lineWidth = Math.max(1.5, 0.14 * (base.s || 10));
    strokeSeg(ctx, r, [x, y, 0], [x, y, 7.5]);
    strokeSeg(ctx, r, [x, y, 7.5], [x * 0.75, y, 7.5]);
    const head = proj(r, x * 0.75, y, 7.5);
    if (head.behind) return;
    const gr = Math.max(10, 0.9 * head.s);
    ctx.drawImage(glowSprite(r, col, 0.7), head.x - gr, head.y + 1 - gr * 0.6, gr * 2, gr * 1.2);
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.ellipse(head.x, head.y + 1, Math.max(3, 0.35 * head.s), Math.max(1.5, 0.12 * head.s), 0, 0, Math.PI * 2); ctx.fill();
  }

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
    const pos = proj(r, p.x, p.y, 0);
    if (pos.behind) return;
    drawShadow(ctx, r, p.x, p.y, 0.55, 0.45);
    ctx.save();
    ctx.strokeStyle = p.ch.colors.glow;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1.5;
    if (groundEllipse(ctx, r, p.x, p.y, 0.6)) ctx.stroke();
    ctx.restore();
    const pose = playerPose(r, g, p, pos);
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.scale(pos.s * SPRITE_SCALE, pos.s * SPRITE_SCALE);
    CT.drawCharacter(ctx, p.ch.id, pose, r.quality === 2 ? Math.max(0.3, pos.s / 45) : 0);
    ctx.restore();
  }

  // How a player stands this frame, for CT.drawCharacter. pos is their feet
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
      lod: r.quality,
    };
  }

  // The ball's on-screen radius and glow radius (CSS px) at dist metres
  // from the eye (render3d.js sizes its sphere and glow with this too).
  // A real ball is 6.7 cm across (0.0335 m radius).
  // Chase view: twice life size, never under 2.8 px, so it reads from up
  // high. First person: you stand on the court, so twice life size looked
  // too big there (Rahul, 2026-12-14); it is 1.5x life size, floored at 2 px
  // so the far ball still reads. VR: true size all the
  // way to the far baseline (floor 0.9 px). A flat-screen floor stops it
  // shrinking past ~7 m, and with both eyes saying "far" the brain reads a
  // ball that stops shrinking as one that grows. Capped when it flies past
  // your face.
  const BALL_R = 0.0335;
  function ballSize(r, dist) {
    const f = r.cam.f, d = Math.max(0.05, dist);
    const t = (0.075 * f) / d;   // twice life size
    if (r.vr) {
      const rad = Math.min(r.H * 0.04, Math.max(0.9, t));
      return { rad, glow: Math.max(rad * 1.6, t * 4) };
    }
    const rad = r.view === 'first'
      ? Math.min(r.H * 0.04, Math.max(2, (BALL_R * 1.5 * f) / d))
      : Math.min(r.H * 0.04, Math.max(2.8, t));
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
  function hotTrail(heat, fr) {
    // tail: magenta-orange, head: the ball's yellow
    const t = fr;
    const R = 255, G = Math.round(90 + 165 * t * t), B = Math.round(140 * (1 - t) + 74 * t);
    return `rgba(${R},${G},${B},${fr * (0.45 + 0.4 * heat)})`;
  }

  function drawBall(ctx, r, g) {
    const b = g.ball;
    if (!b.active) return;
    const sh = ballShadow(b.pos.z, 0.09);
    drawShadow(ctx, r, b.pos.x, b.pos.y, sh.rad, sh.alpha);
    const p = proj(r, b.pos.x, b.pos.y, b.pos.z);
    if (p.behind) return;
    const trailK = trailWidth(r);
    if (g.trail.length > 1 && trailK > 0.02) {
      const heat = trailHeat(r);
      ctx.save();
      ctx.lineCap = 'round';
      // (a fast shot's trail runs the whole length kept, an ordinary one 10)
      const T = g.trail, i0 = heat > 0 ? 1 : Math.max(1, T.length - 9), len = T.length - i0 + 1;
      for (let i = i0; i < T.length; i++) {
        const s = segment(r, [T[i - 1].x, T[i - 1].y, T[i - 1].z], [T[i].x, T[i].y, T[i].z]);
        if (!s) continue;
        // (the real ball leaves only a faint streak)
        const fr = (i - i0 + 1) / len;
        ctx.strokeStyle = r.realBall ? `rgba(225,232,170,${fr * fr * (0.18 + 0.3 * heat)})` : heat > 0 ? hotTrail(heat, fr) : `rgba(228,255,74,${fr * 0.45})`;
        ctx.lineWidth = Math.max(r.vr ? 0.6 : 1.5, 0.08 * s[1].s) * fr * trailK;   // normal width on power shots too (Rahul)
        ctx.beginPath(); ctx.moveTo(s[0].x, s[0].y); ctx.lineTo(s[1].x, s[1].y); ctx.stroke();
      }
      ctx.restore();
    }
    // (by straight-line distance in first person and VR, so it doesn't swell
    // at the edge of the view; by view depth in the chase view, as before)
    const s = r.view === 'first' || r.vr ? sizeAt(r, b.pos.x, b.pos.y, b.pos.z) : p.s;
    const sz = ballSize(r, r.cam.f / Math.max(1e-6, s));
    const rad = sz.rad, gr = sz.glow;
    if (r.realBall) { drawRealBall(ctx, p.x, p.y, rad, g); return; }
    ctx.drawImage(glowSprite(r, PAL.ballGlow, 0.8), p.x - gr, p.y - gr, gr * 2, gr * 2);
    ctx.fillStyle = PAL.ball;
    ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, Math.PI * 2); ctx.fill();
  }

  // A real tennis ball: optic-yellow felt lit from above, dark underneath,
  // and (when it's big enough to see) its white seam turning with the spin
  function drawRealBall(ctx, x, y, rad, g) {
    const gr = ctx.createRadialGradient(x - rad * 0.35, y - rad * 0.45, rad * 0.1, x, y, rad);
    gr.addColorStop(0, '#e6f25a'); gr.addColorStop(0.6, '#b9cc2c'); gr.addColorStop(1, '#55600e');
    ctx.fillStyle = gr;
    ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
    if (rad < 3) return;
    const a = (g.time || 0) * 9;
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.clip();
    ctx.strokeStyle = 'rgba(245,245,230,0.85)'; ctx.lineWidth = Math.max(0.8, rad * 0.12);
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * rad * 0.95, y + Math.sin(a) * rad * 0.95, rad * 0.75, 0, Math.PI * 2);
    ctx.stroke();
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
    // (half size in VR, where it sits in front of the ball you're watching)
    const k = r.vr ? 0.5 : 1;
    const base = (first ? 16 : Math.max(9, 0.16 * c.s)) * k;
    const rad = base + info.t * 70 * k;
    ctx.save();
    ctx.strokeStyle = info.reach ? PAL.guide : PAL.warn;
    ctx.globalAlpha = 0.35 + 0.65 * (1 - info.t / 0.9);
    ctx.lineWidth = r.vr ? 1.5 : 2;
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
    if (r.zen) return;
    if (land) {
      ctx.save();
      ctx.strokeStyle = 'rgba(228,255,74,0.7)';
      ctx.lineWidth = 2;
      const L = land, k = 0.3;
      strokeSeg(ctx, r, [L.x - k, L.y - k], [L.x + k, L.y + k]);
      strokeSeg(ctx, r, [L.x + k, L.y - k], [L.x - k, L.y + k]);
      ctx.restore();
    }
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
  // Your racket in the headset, in the world rather than stuck to the
  // screen, so each eye sees it from its own side and it meets the ball
  // where the ball really is. It waits in front of you, eases into a
  // backswing as the ball comes, and on the shot sweeps through the spot
  // the ball was struck at and follows through across your body (a serve
  // or smash: up and over). Pure decoration: it's
  // worked out from the swing the game already plays, never fed back to it.
  const SWING = { into: 0.07, through: 0.42, back: 0.5 };   // seconds: into the ball, follow-through, back to ready

  // (both eyes draw the same frame, so it moves on once per game step)
  function racketHead(r, g, p) {
    const k = r.racket || (r.racket = { was: -1, contact: null, wing: 'fh', tossT: -1, at: null, head: null, t0: -1, from: null, sd: 1 });
    if (k.at === g.time && k.head) return k.head;
    const dt = k.at === null ? 0 : Math.max(0, Math.min(0.1, (g.time - k.at) / (g.timeScale || 1)));
    k.at = g.time;
    if (g.phase === 'toss' && g.server === p.side) { if (k.tossT < 0) k.tossT = g.time; } else k.tossT = -1;
    const swinging = k.t0 >= 0 || (p.swing >= 0 && k.was < 0);
    const target = racketPose(r, g, p, k);
    // a stroke follows its path exactly; the rest of the time the racket
    // glides towards where it wants to be, so it never jumps
    if (swinging || !k.head) k.head = target;
    else {
      const e = 1 - Math.exp(-dt * 9);
      k.head = { x: k.head.x + (target.x - k.head.x) * e, y: k.head.y + (target.y - k.head.y) * e, z: k.head.z + (target.z - k.head.z) * e };
    }
    return k.head;
  }

  function racketPose(r, g, p, k) {
    const b = g.ball, fwd = p.fwd;
    const f = { x: 0, y: fwd }, rt = { x: fwd, y: 0 };   // forward, and to your right
    const at = (sd, ang, z) => {
      // round the shoulder on side `sd`: 0 = straight out to that side, + = forward
      const S = { x: p.x + rt.x * sd * 0.2, y: p.y + rt.y * sd * 0.2 };
      const cx = Math.cos(ang), sy = Math.sin(ang);
      return { x: S.x + 0.85 * (rt.x * sd * cx + f.x * sy), y: S.y + 0.85 * (rt.y * sd * cx + f.y * sy), z };
    };
    const ease = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
    const lerp = (a, c, t) => ({ x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t, z: a.z + (c.z - a.z) * t });
    const ready = at(1, 1.0, 1.05);
    // the moment of contact: remember where the ball was, and where the racket was
    if (p.swing >= 0 && k.was < 0) {
      k.wing = p.swingWing;
      const back = Math.min(0.1, p.swing * 0.28);
      k.contact = b.active ? { x: b.pos.x - b.vel.x * back, y: b.pos.y - b.vel.y * back, z: b.pos.z - b.vel.z * back } : null;
      k.t0 = g.time;
      k.from = k.head || ready;
    }
    k.was = p.swing;
    if (k.t0 >= 0) {
      const t = (g.time - k.t0) / (g.timeScale || 1);
      const up = k.wing === 'serve' || k.wing === 'oh';
      const sd = k.wing === 'bh' ? -1 : 1;
      const hit = k.contact || (up ? at(1, 0.6, 2.5) : at(sd, 0.35, 1.0));
      const finish = up ? at(-1, 1.2, 0.85) : at(-sd, 1.05, 1.55);
      if (t < SWING.into) return lerp(k.from, hit, ease(t / SWING.into));
      if (t < SWING.into + SWING.through) {
        // through the ball and round to the other side, bowing out a little
        const u = ease((t - SWING.into) / SWING.through);
        const mid = up ? at(0.2, 1.1, 1.9) : at(0, 1.25, (hit.z + finish.z) / 2 + 0.1);
        const a1 = lerp(hit, mid, u), a2 = lerp(mid, finish, u);
        return lerp(a1, a2, u);
      }
      if (t < SWING.into + SWING.through + SWING.back) return lerp(finish, ready, ease((t - SWING.into - SWING.through) / SWING.back));
      k.t0 = -1;
    }
    // on your serve, behind your head under the toss
    if (k.tossT >= 0) return lerp(ready, at(1, -0.9, 1.9), ease((g.time - k.tossT) / (g.timeScale || 1) * 2.5));
    // a backswing as the ball comes, on the side it's coming to (decided
    // once, when the backswing starts, so it doesn't flip mid-way)
    let prep = 0;
    if (g.phase === 'rally' && b.active && b.inFlight && b.lastHitter !== p.side) {
      const closing = -fwd * b.vel.y, dist = fwd * (b.pos.y - p.y);
      if (closing > 1 && dist > -0.5) prep = Math.max(0, Math.min(1, 1 - (dist / closing - 0.15) / 0.6));
    }
    if (prep === 0) k.sd = (b.pos.x - p.x) * fwd >= -0.05 ? 1 : -1;
    else if (k.prepWas === 0) k.sd = (b.pos.x - p.x) * fwd >= -0.05 ? 1 : -1;
    k.prepWas = prep;
    return lerp(ready, at(k.sd, -1.15, 1.2), ease(prep));
  }

  function drawRacketWorld(ctx, r, g, p, head) {
    const col = p.ch.colors.glow;
    const P = (q) => proj(r, q.x, q.y, q.z);
    const add = (a, v, m) => ({ x: a.x + v.x * m, y: a.y + v.y * m, z: a.z + v.z * m });
    // the frame's axes: u along the shaft, w across the face (upright when it can be)
    const S = { x: p.x, y: p.y, z: 1.35 };
    const d = { x: head.x - S.x, y: head.y - S.y, z: head.z - S.z }, L = Math.hypot(d.x, d.y, d.z) || 1;
    const u = { x: d.x / L, y: d.y / L, z: d.z / L };
    let w = { x: -u.z * u.x, y: -u.z * u.y, z: 1 - u.z * u.z };
    let wl = Math.hypot(w.x, w.y, w.z);
    if (wl < 0.3) { w = { x: -u.y, y: u.x, z: 0 }; wl = Math.hypot(w.x, w.y) || 1; }
    w = { x: w.x / wl, y: w.y / wl, z: w.z / wl };
    const RU = 0.17, RW = 0.135;   // the head's half-length and half-width (m)
    const onHead = (t, m) => add(add(head, u, RU * (m || 1) * Math.cos(t)), w, RW * (m || 1) * Math.sin(t));
    const px = sizeAt(r, head.x, head.y, head.z);
    if (P(head).behind) return;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // handle: butt, grip, and the throat's two arms opening into the head
    const throat = add(head, u, -RU - 0.11), butt = add(head, u, -RU - 0.47), gripTop = add(head, u, -RU - 0.25);
    const arms = [onHead(Math.PI - 0.55), onHead(Math.PI + 0.55)];
    const T = P(throat), B = P(butt), G = P(gripTop), A0 = P(arms[0]), A1 = P(arms[1]);
    if ([T, B, G, A0, A1].some((q) => q.behind)) { ctx.restore(); return; }
    ctx.strokeStyle = '#0d0c18'; ctx.lineWidth = Math.max(3, px * 0.034);
    ctx.beginPath(); ctx.moveTo(B.x, B.y); ctx.lineTo(G.x, G.y); ctx.stroke();   // grip
    ctx.strokeStyle = '#2b2846'; ctx.lineWidth = Math.max(1, px * 0.01);
    for (let i = 1; i < 6; i++) {   // grip wrap
      const q = P(add(butt, u, 0.04 * i)), n = P(add(add(butt, u, 0.04 * i + 0.02), w, 0.012));
      if (!q.behind && !n.behind) { ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(n.x, n.y); ctx.stroke(); }
    }
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(B.x, B.y, Math.max(1.5, px * 0.02), 0, Math.PI * 2); ctx.fill();   // butt cap
    const beam = (a, c) => {
      ctx.strokeStyle = '#16142a'; ctx.lineWidth = Math.max(2.5, px * 0.024);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(c.x, c.y); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, px * 0.008);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(c.x, c.y); ctx.stroke();
    };
    beam(G, T); beam(T, A0); beam(T, A1);
    // the string bed: crossing strings over a faint fill
    const ring = [];
    for (let i = 0; i <= 28; i++) { const q = P(onHead((i / 28) * Math.PI * 2)); if (q.behind) { ctx.restore(); return; } ring.push(q); }
    const outline = () => { ctx.beginPath(); ring.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath(); };
    outline();
    ctx.fillStyle = 'rgba(234,230,255,0.06)'; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.strokeStyle = 'rgba(234,230,255,0.3)'; ctx.lineWidth = Math.max(0.6, px * 0.0035);
    ctx.beginPath();
    for (let i = -7; i <= 7; i++) {
      const m1 = P(add(add(head, w, RW * i / 8), u, -RU)), m2 = P(add(add(head, w, RW * i / 8), u, RU));
      const c1 = P(add(add(head, u, RU * i / 8), w, -RW)), c2 = P(add(add(head, u, RU * i / 8), w, RW));
      if (!m1.behind && !m2.behind) { ctx.moveTo(m1.x, m1.y); ctx.lineTo(m2.x, m2.y); }
      if (!c1.behind && !c2.behind) { ctx.moveTo(c1.x, c1.y); ctx.lineTo(c2.x, c2.y); }
    }
    ctx.stroke();
    ctx.restore();
    // the frame: a dark rim with a neon edge
    outline();
    ctx.strokeStyle = '#16142a'; ctx.lineWidth = Math.max(3, px * 0.03); ctx.stroke();
    ctx.shadowColor = col; ctx.shadowBlur = r.quality ? Math.min(18, px * 0.04) : 0;
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.2, px * 0.011); ctx.stroke();
    ctx.restore();
  }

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
    ctx.strokeStyle = '#1c1b2a'; ctx.lineWidth = u * 0.032;   // grip
    ctx.beginPath(); ctx.moveTo(0, u * 0.06); ctx.lineTo(0, -len + ry * 0.2); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = u * 0.008;
    ctx.beginPath(); ctx.moveTo(0, -len * 0.45); ctx.lineTo(-rx * 0.5, -len - ry * 0.3); ctx.moveTo(0, -len * 0.45); ctx.lineTo(rx * 0.5, -len - ry * 0.3); ctx.stroke();
    ctx.translate(0, -len - ry);
    ctx.strokeStyle = hexA(PAL.line, 0.35); ctx.lineWidth = 1;   // strings
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.save(); ctx.clip();
    for (let i = -4; i <= 4; i++) { ctx.moveTo(i * rx / 5, -ry); ctx.lineTo(i * rx / 5, ry); ctx.moveTo(-rx, i * ry / 5); ctx.lineTo(rx, i * ry / 5); }
    ctx.stroke();
    ctx.restore();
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
    const d3 = !r.vr && r.want3d && r.three && r.three.ready && r.three.loaded() ? r.three : null;
    show3d(r, !!d3);
    let out = ctx;
    if (r.vr) drawStereo(ctx, r, g, human, info, land);
    else if (d3 && r.calib) {
      // Auto graphics is testing the finished 3D view (watchFrameRate): it
      // is drawn as in play, with the loading sky over it on the guides'
      // canvas, so its cost is timed but it isn't seen until the level is set
      d3.draw(r, g, human, now);
      out = r.ov.getContext('2d');
      out.setTransform(r.dpr, 0, 0, r.dpr, 0, 0);
      drawLoading(out, r, now);
    }
    else if (loading3d(r)) {
      // the 3D theme is still loading: a plain night sky, not the flat theme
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
    } else drawScene(ctx, r, g, human, info, land);
    if (SHOW_FPS) drawFps(out, r, dt, d3 || (r.vr && r.want3d && r.three && r.three.ready ? r.three : null));
    watchFrameRate(r, dt, (performance.now() - now) / 1000, g);
  }

  // true while the loading sky covers the court (main.js holds the match
  // and ignores touches meanwhile, as nothing of it can be seen)
  function loading3d(r) {
    return !r.vr && !!r.want3d && !r.threeFailed && !r.late && !(r.three && r.three.ready && r.three.loaded() && !r.calib);
  }

  // what shows while the 3D theme loads: the night sky's colours and a thin
  // bar along the horizon that fills as the files come in
  function drawLoading(ctx, r, now) {
    const W = r.W, H = r.H, hz = H * 0.62;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#02030a'); sky.addColorStop(0.5, '#0a0d26'); sky.addColorStop(0.62, '#2b1645'); sky.addColorStop(1, '#07070b');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    const p = r.three && r.three.ready ? r.three.progress() : 0;
    const bw = Math.min(220, W * 0.5), x = (W - bw) / 2;
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(x, hz, bw, 2);
    // (creeps on a little while a file is on its way, so it never looks stuck)
    const shown = r.loadShown = Math.max(r.loadShown || 0, Math.min(p + 0.15, (r.loadShown || 0) + 0.002), p);
    ctx.fillStyle = '#7ef9ff'; ctx.fillRect(x, hz, bw * Math.min(1, shown), 2);
    ctx.font = '600 11px Tektur, sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = `rgba(200,220,255,${0.45 + 0.2 * Math.sin(now / 300)})`;
    ctx.fillText(r.calib && p >= 1 ? 'TUNING THE GRAPHICS' : 'LOADING THE ROOFTOP', W / 2, hz - 10);
  }

  // ?fps: frames a second (averaged over the last second) in the corner
  // ?prof: the 3D theme's draw calls, triangles, textures and glow setting too
  const SHOW_PROF = /[?&]prof\b/.test(location.search);
  const SHOW_FPS = SHOW_PROF || /[?&]fps\b/.test(location.search);
  function drawFps(ctx, r, dt, d3) {
    const f = r.fps || (r.fps = { n: 0, t: 0, v: 0 });
    f.n++; f.t += dt;
    if (f.t >= 1) { f.v = f.n / f.t; f.n = 0; f.t = 0; }
    ctx.save();
    ctx.font = '700 13px sans-serif'; ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(4, r.H - 24, 140, 20);
    ctx.fillStyle = '#e4ff4a';
    ctx.fillText(`${f.v.toFixed(0)} fps${d3 ? ' 3D' : ''}${r.vr && r.vrHalf ? ' ½' : ''} x${d3 ? d3.stats().dpr : r.dpr}`, 10, r.H - 9);
    if (d3 && SHOW_PROF) {
      const s = d3.stats();
      const lines = [`${s.calls} draws  ${(s.tris / 1000).toFixed(0)}k tris`, `${s.tex} textures  ${s.geo} meshes`, `${s.glow}  bake ${s.bake}`];
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(4, r.H - 28 - lines.length * 17, 170, lines.length * 17 + 2);
      ctx.fillStyle = '#e4ff4a';
      lines.forEach((t, i) => ctx.fillText(t, 10, r.H - 32 - (lines.length - 1 - i) * 17));
    }
    ctx.restore();
  }

  // VR: the left half of the screen for the left eye, the right half for
  // the right, each from its own eye 64 mm apart.
  //
  // Each eye's scene is drawn into its own picture, a little bigger than
  // the eye (WARP spare all round), and every frame that picture is shown
  // moved and turned by however far your head has gone since it was drawn.
  // So the view keeps up with your head every frame even on a phone that
  // can only draw the scene every other frame: when drawing both eyes takes
  // longer than VR_SLOW, Auto graphics first steps the quality down; at the
  // lowest (or a fixed) level the scene is then redrawn every second frame
  // and only the head-turn shift runs every frame (what VR headsets call
  // timewarp).
  const WARP = 0.1;
  const VR_SLOW = 0.009, VR_FAST = 0.005;   // seconds to draw both eyes: go to half rate above, back to full below

  function eyeBuffer(r, i, w, h) {
    const bufs = r.eyeBufs || (r.eyeBufs = [0, 1].map(() => { const cv = document.createElement('canvas'); return { cv, ctx: cv.getContext('2d', { alpha: false }) }; }));
    const b = bufs[i], pw = Math.round(w * r.dpr), ph = Math.round(h * r.dpr);
    if (b.cv.width !== pw || b.cv.height !== ph) { b.cv.width = pw; b.cv.height = ph; }
    return b;
  }

  function drawStereo(ctx, r, g, human, info, land) {
    const c = r.cam, v = r.vr, eyeW = r.W, eyeH = r.H;
    const mx = Math.round(eyeW * WARP), my = Math.round(eyeH * WARP), bw = eyeW + 2 * mx, bh = eyeH + 2 * my;
    const cxOf = (i) => (i ? r.lensX : eyeW - r.lensX);   // under the lens: lensX either side of the screen's middle
    const d3 = r.want3d && r.three && r.three.ready ? r.three : null;
    if (d3) watchVR3d(r);
    r.vrOdd = !r.vrOdd;
    if (!r.eyePose || !r.vrHalf || r.vrOdd) {
      const t0 = performance.now();
      const x0 = c.x, y0 = c.y, cy0 = c.cy;
      r.W = bw; r.H = bh; c.cy = my + eyeH / 2;
      for (let i = 0; i < 2; i++) {
        const s = i ? 1 : -1;   // left eye, then right
        const b = eyeBuffer(r, i, bw, bh);
        b.ctx.setTransform(r.dpr, 0, 0, r.dpr, 0, 0);
        c.cx = mx + cxOf(i);
        c.x = x0 + c.R.x * s * IPD / 2; c.y = y0 + c.R.y * s * IPD / 2;
        if (d3) {
          // Concrete 3D: three.js draws this eye (no glow, see render3d.js),
          // copied into the eye's buffer, with the guides and racket on top
          d3.draw(r, g, human, t0);
          b.ctx.setTransform(1, 0, 0, 1, 0, 0);
          b.ctx.drawImage(d3.canvas, 0, 0, b.cv.width, b.cv.height);
          b.ctx.setTransform(r.dpr, 0, 0, r.dpr, 0, 0);
          drawEyeOverlay(b.ctx, r, g, human, info, land);
        } else drawScene(b.ctx, r, g, human, info, land);
      }
      r.W = eyeW; r.H = eyeH; c.cy = cy0; c.x = x0; c.y = y0;
      r.eyePose = { yaw: v.yaw, pitch: v.pitch };
      r.vrWork.push((performance.now() - t0) / 1000);
      if (r.vrWork.length >= 30) {
        const work = r.vrWork.reduce((a, w) => a + w, 0) / r.vrWork.length;
        r.vrWork.length = 0;
        if (work > VR_SLOW && v.gfx === 'auto' && r.quality > 0 && !r.vrHalf) { r.quality--; resize(r, ...r.args); }
        else if (work > VR_SLOW) r.vrHalf = true;
        else if (work < VR_FAST && !(d3 && r.vr3dSlow)) r.vrHalf = false;
      }
    }
    // turning right moves the picture left; looking up moves it down
    const dYaw = angleDiff(v.yaw, r.eyePose.yaw), dPitch = v.pitch - r.eyePose.pitch;
    const sx = -c.f * Math.tan(dYaw), sy = c.f * Math.tan(dPitch);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, eyeW * 2, eyeH);
    for (let i = 0; i < 2; i++) {
      ctx.save();
      ctx.translate(i * eyeW, 0);
      ctx.beginPath(); ctx.rect(0, 0, eyeW, eyeH); ctx.clip();
      c.cx = cxOf(i);
      ctx.save();
      // tilting your head turns the picture the other way
      if (v.roll) { ctx.translate(c.cx, c.cy); ctx.rotate(v.roll); ctx.translate(-c.cx, -c.cy); }
      ctx.drawImage(r.eyeBufs[i].cv, sx - mx, sy - my, bw, bh);
      ctx.restore();
      drawHeadUp(ctx, r, g, human, info);
      ctx.restore();
    }
    // a white line down the middle, to line up with the headset's divider
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(eyeW - 1, 0, 2, eyeH);
    c.cx = eyeW / 2;
  }

  // Concrete 3D in VR: the GPU's work doesn't show in the drawing time, so
  // the frame rate itself is watched. Under VR3D_HALF fps the scene redraws
  // every other frame (the picture still follows your head every frame). It
  // stays 3D however slow it gets, on purpose: ?fps shows the rate.
  const VR3D_HALF = 50;
  function watchVR3d(r) {
    const now = performance.now(), w = r.vr3dWatch || (r.vr3dWatch = { t: 0, n: 0, skip: 30 });
    if (w.last && now - w.last < 250) {
      // the first half second after going into VR (or changing pace) is skipped
      if (w.skip > 0) w.skip--;
      else { w.t += now - w.last; w.n++; }
    }
    w.last = now;
    if (w.n < 60) return;
    const fps = 1000 * w.n / w.t;
    w.t = 0; w.n = 0;
    r.vr3dSlow = fps < VR3D_HALF + 5;
    if (fps >= VR3D_HALF) return;
    if (!r.vrHalf) { r.vrHalf = true; w.skip = 30; }
  }

  // what drawScene adds over the world, for an eye drawn in 3D
  function drawEyeOverlay(ctx, r, g, human, info, land) {
    for (const m of g.marks) {
      ctx.strokeStyle = `rgba(228,255,74,${(1 - m.age / 1.2) * 0.8})`;
      ctx.lineWidth = 1.5;
      if (groundEllipse(ctx, r, m.x, m.y, 0.12 + m.age * 0.5)) ctx.stroke();
    }
    drawGuides(ctx, r, g, human, info, land);
    // the racket is the nearest thing there is, so it goes over the world
    drawRacketWorld(ctx, r, g, g.players[human], racketHead(r, g, g.players[human]));
    if (r.view === 'first' && !r.zen) drawTimingRing(ctx, r, g, info);
  }

  // VR's marks that stay with your head, drawn fresh every frame: an arrow
  // to a ball on its way that you can't see, a ring in the middle of each
  // eye filling up while you hold the button (full: a power shot), and any
  // message.
  function drawHeadUp(ctx, r, g, human, info) {
    const v = r.vr, c = r.cam;
    // an arrow at the edge points to a ball on its way that you can't see
    const hit = CT.VR.timeToHit(g, human, info);
    if (hit && hit.t < 0.9 && hit.t > -0.15) {
      ctx.save();
      const b = g.ball, bv = toCam(c, b.pos.x, b.pos.y, b.pos.z);
      const p = bv.z > NEAR ? fromCamToScreen(c, bv) : null;
      const m = 24;
      if (b.active && (!p || p.x < m || p.x > r.W - m || p.y < m || p.y > r.H - m)) {
        const a = Math.atan2(-bv.y, bv.x || 1e-6), d = Math.min(r.W, r.H) * 0.36;
        const x = c.cx + Math.cos(a) * d, y = c.cy + Math.sin(a) * d;
        ctx.fillStyle = PAL.ball;
        ctx.translate(x, y); ctx.rotate(a);
        ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-6, -8); ctx.lineTo(-2, 0); ctx.lineTo(-6, 8); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }
    ctx.save();
    if (v.charge > 0) {
      ctx.strokeStyle = v.charge >= 1 ? PAL.net : PAL.ball; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(c.cx, c.cy, 9, -Math.PI / 2, -Math.PI / 2 + v.charge * Math.PI * 2); ctx.stroke();
    }
    // the pause menu: choices fixed around you, the one you face lit up
    if (v.menu) {
      const u = Math.min(r.W, r.H);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, 0, r.W, r.H); ctx.clip();
      ctx.textAlign = 'center';
      for (const it of v.menu.items) {
        // row 1 (settings) sits under the main row, a little smaller
        const r1 = it.row === 1;
        const x0 = c.cx + c.f * Math.tan(CT.clamp(it.yaw - v.yaw, -1.2, 1.2)), y = c.cy + u * (r1 ? 0.17 : 0.03);
        const on = it.id === v.menu.sel;
        ctx.font = `900 ${Math.round(u * (on ? 0.06 : 0.048) * (r1 ? 0.8 : 1))}px Tektur, sans-serif`;
        const w = ctx.measureText(it.label).width + u * 0.06, h = u * (r1 ? 0.09 : 0.11);
        // the one you face is kept inside the eye; the rest run off its
        // edge (clipped), so labels never pile up there
        const x = on ? CT.clamp(x0, w / 2 + 4, r.W - w / 2 - 4) : x0;
        ctx.fillStyle = on ? 'rgba(255,63,180,0.25)' : 'rgba(10,8,30,0.7)';
        ctx.strokeStyle = on ? PAL.net : 'rgba(157,149,201,0.6)'; ctx.lineWidth = on ? 2 : 1;
        ctx.beginPath(); ctx.rect(x - w / 2, y - h * 0.68, w, h); ctx.fill(); ctx.stroke();
        ctx.fillStyle = on ? '#ffffff' : '#9d95c9';
        ctx.fillText(it.label, x, y);
      }
      ctx.restore();
    }
    if (v.prompt) {
      const u = Math.min(r.W, r.H);
      ctx.textAlign = 'center';
      ctx.shadowColor = PAL.guide; ctx.shadowBlur = 12;
      ctx.fillStyle = '#eae6ff';
      // shrunk to fit the eye, and kept inside it (a phone held upright has narrow eyes)
      const line = (text, weight, size, y) => {
        ctx.font = `${weight} ${Math.round(size)}px ${weight > 500 ? 'Tektur' : '"Chakra Petch"'}, sans-serif`;
        const w = ctx.measureText(text).width, k = Math.min(1, (r.W * 0.9) / w);
        if (k < 1) ctx.font = `${weight} ${Math.floor(size * k)}px ${weight > 500 ? 'Tektur' : '"Chakra Petch"'}, sans-serif`;
        const half = (w * k) / 2 + 4;
        ctx.fillText(text, CT.clamp(c.cx, half, r.W - half), y);
      };
      line(v.prompt, 900, u * 0.075, c.cy - u * 0.12);
      // the pause menu's score, between the title and the choices
      if (v.score) { ctx.shadowBlur = 0; ctx.fillStyle = PAL.ball; line(v.score, 600, u * 0.04, c.cy - u * 0.065); ctx.shadowBlur = 12; ctx.fillStyle = '#eae6ff'; }
      if (v.sub) {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#9d95c9';
        // below the settings row when there is one
        const y = c.cy + u * (v.menu && v.menu.items.some((it) => it.row === 1) ? 0.28 : 0.16);
        line(v.sub, 500, u * 0.045, y);
        // and the match stats under it
        if (v.stats) { ctx.fillStyle = PAL.ball; line(v.stats, 600, u * 0.04, y + u * 0.07); }
      }
    }
    ctx.restore();
  }

  const CAR = 0, LAMP = 1, PLAYER = 2, RACKET = 3, NET = 4, BALL = 5;
  const scene = [];
  let sceneN = 0;
  function sceneItem(d, kind, o) {
    const it = scene[sceneN] || (scene[sceneN] = { d: 0, kind: 0, o: null });
    it.d = d; it.kind = kind; it.o = o;
    sceneN++;
  }

  // Over the 3D view: what drawScene draws on the court that isn't scenery.
  function drawOverlay(ctx, r, g, human, info, land) {
    for (const m of g.marks) {
      ctx.strokeStyle = `rgba(228,255,74,${(1 - m.age / 1.2) * 0.8})`;
      ctx.lineWidth = 1.5;
      if (groundEllipse(ctx, r, m.x, m.y, 0.12 + m.age * 0.5)) ctx.stroke();
    }
    drawGuides(ctx, r, g, human, info, land);
    if (r.view === 'first') {
      drawRacketView(ctx, r, g, g.players[human]);
      if (!r.zen) drawTimingRing(ctx, r, g, info);
    }
  }

  function drawScene(ctx, r, g, human, info, land) {
    drawSky(ctx, r);
    drawBillboard(ctx, r);
    drawLot(ctx, r);
    drawCourt(ctx, r);

    for (const m of g.marks) {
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
    if (r.vr) {
      const head = racketHead(r, g, g.players[human]);
      sceneItem(depth(head.x, head.y), RACKET, head);
    }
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
      if (it.kind === CAR) drawCar(ctx, r, o);
      else if (it.kind === LAMP) drawLamp(ctx, r, o);
      else if (it.kind === PLAYER) drawPlayer(ctx, r, g, o);
      else if (it.kind === RACKET) drawRacketWorld(ctx, r, g, g.players[human], o);
      else if (it.kind === NET) drawNet(ctx, r);
      else drawBall(ctx, r, g);
      it.o = null;
    }
    if (r.view === 'first') {
      if (!r.vr) drawRacketView(ctx, r, g, g.players[human]);
      if (!r.zen) drawTimingRing(ctx, r, g, info);
    }
  }

  CT.createRenderer = createRenderer;
  CT.resizeRenderer = resize;
  CT.refreshRenderer = refresh;
  CT.loading3d = loading3d;
  CT.setView = setView;
  CT.setVR = setVR;
  CT.setQuality = setQuality;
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
  // for js/render3d.js
  CT.R2D = { COURT, PAL, LAMPS, CARS, BOARD, BOARD_TEX, LOT_EDGE, LOT_BACK, STALL_IN, STALL_OUT, STALL_W, SPRITE_SCALE, hash, proj, sizeAt, playerPose, boardSource };
  CT.showBillboard = showBillboard;
  CT.BOARD_ANIMS = Object.keys(BOARD_ANIMS);
  CT.drawBoardAnim = (id, ctx, r, age, data) => BOARD_ANIMS[id](ctx, r, age, data);
  CT.showOpponent = showOpponent;
  CT.showLineCall = showLineCall;
  CT.ballShadow = ballShadow;
  CT.ballSize = ballSize;
  CT.showPing = showPing;
  CT.showScore = showScore;
  CT.setZen = setZen;
  CT.unproject = unproject;
  CT.project = proj;
})();
