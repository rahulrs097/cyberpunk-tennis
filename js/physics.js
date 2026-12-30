// Court geometry, ball physics and the shot solver.
// World units are metres and seconds. x = across the court, y = along it
// (net at y = 0, the bottom player's half is y < 0), z = height.
// Everything here is deterministic: the same inputs always give the same flight.
(function () {
  const CT = (window.CT = window.CT || {});

  const COURT = {
    HL: 11.885,        // half length (net to baseline)
    SW: 4.115,         // singles half width
    DW: 5.485,         // doubles half width
    SL: 6.40,          // net to service line
    LW: 0.05,          // line width (the baselines are twice that)
    NET_C: 0.914,      // net height at the centre strap
    NET_P: 1.07,       // net height at the posts
    POST_X: 6.4,
    PARK: 7.2,         // the yellow dashed line: past it are the parking bays
  };

  const PHYS = {
    G: 9.81,
    R: 0.033,          // ball radius
    K_DRAG: 0.014,     // quadratic air drag
    K_MAG: 0.26,       // topspin dip (per unit spin, per m/s)
    K_SIDE: 0.10,      // sidespin curve
    DT: 1 / 240,       // fixed simulation step
    // Bounce on a medium-pace hard court (ITF court pace rating ~35).
    E: 0.81,           // vertical coefficient of restitution
    SETTLE: 0.5,       // m/s: a ball landing slower than this (a hop under ~1.3 cm) stops bouncing and rolls
    MU: 0.6,           // ball-court sliding friction
    ALPHA: 0.55,       // ball moment of inertia, I / (m R^2)
    K_AIR: 0.0363,     // rho * A / 2m: turns a lift coefficient into m^-1
  };

  function netHeight(x) {
    return COURT.NET_C + (COURT.NET_P - COURT.NET_C) * Math.min(1, Math.abs(x) / COURT.POST_X);
  }

  function makeBall() {
    return {
      pos: { x: 0, y: 0, z: 1 },
      vel: { x: 0, y: 0, z: 0 },
      spin: 0,         // + topspin, - backspin (roughly -1..1.2)
      side: 0,         // + curves to the hitter's right
      active: false,
      inFlight: false, // false while being tossed
      bounces: 0,
      lastHitter: -1,
      isServe: false,
      netted: false,
    };
  }

  function cloneBall(b) {
    return {
      pos: { ...b.pos }, vel: { ...b.vel }, spin: b.spin, side: b.side,
      active: b.active, inFlight: b.inFlight, bounces: b.bounces, lastHitter: b.lastHitter,
      isServe: b.isServe, netted: b.netted,
    };
  }

  // Game spin is a Magnus strength (accel = K_MAG * spin * speed). Convert it
  // to the speed of the ball's surface (omega * R) and back, through the lift
  // coefficient a real ball would need: C_L = S / (1 + 2S), S = omega R / v.
  function spinToSurface(spin, v) {
    const cl = CT.clamp(PHYS.K_MAG * spin / (PHYS.K_AIR * Math.max(v, 1)), -1 / 3, 1 / 3);
    return v * cl / (1 - 2 * Math.abs(cl));
  }
  function surfaceToSpin(wr, v) {
    const S = wr / Math.max(v, 1);
    return PHYS.K_AIR * Math.max(v, 1) * (S / (1 + 2 * Math.abs(S))) / PHYS.K_MAG;
  }

  // The bounce (Cross / Brody): the court returns E of the vertical speed,
  // and friction at the contact patch slows the ball's bottom surface. It
  // either slides through the bounce (losing MU * (1 + E) * vz of forward
  // speed) or grips and leaves rolling, whichever happens first. Topspin
  // turns the bottom backwards so the ball grips early and keeps its pace;
  // backspin makes it slide hard, so a steep slice checks and a flat one
  // skids through. Nearly every ball leaves the court with topspin.
  function bounce(b) {
    const v = b.vel;
    const vh = Math.sqrt(v.x * v.x + v.y * v.y), vzIn = -v.z;
    const wr = spinToSurface(b.spin, vh);
    const u = vh - wr;                                  // contact patch slip
    const toRoll = PHYS.ALPHA * u / (1 + PHYS.ALPHA);
    const slide = PHYS.MU * (1 + PHYS.E) * vzIn;
    const dv = Math.abs(toRoll) <= slide ? toRoll : Math.sign(u) * slide;
    const vhOut = Math.max(0, vh - dv);
    if (vh > 1e-6) { v.x *= vhOut / vh; v.y *= vhOut / vh; }
    v.z = vzIn * PHYS.E;
    b.spin = surfaceToSpin(wr + dv / PHYS.ALPHA, vhOut);
    b.side *= 0.3;
  }

  // Advance one fixed step. Returns 'bounce', 'net' or null.
  function stepBall(b, dt, opts) {
    const v = b.vel, p = b.pos;
    // (sqrt, not Math.hypot: this runs thousands of times per shot solved,
    // and hypot is several times slower)
    const h2 = v.x * v.x + v.y * v.y;
    const vh = Math.sqrt(h2), sp = Math.sqrt(h2 + v.z * v.z);
    let ax = -PHYS.K_DRAG * sp * v.x;
    let ay = -PHYS.K_DRAG * sp * v.y;
    let az = -PHYS.G - PHYS.K_DRAG * sp * v.z;
    az += -PHYS.K_MAG * b.spin * vh;
    if (vh > 0.1 && b.side) {
      // right-hand perpendicular of the direction of travel
      const px = v.y / vh, py = -v.x / vh;
      ax += PHYS.K_SIDE * b.side * sp * px;
      ay += PHYS.K_SIDE * b.side * sp * py;
    }
    v.x += ax * dt; v.y += ay * dt; v.z += az * dt;
    const prevY = p.y;
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;

    let ev = null;
    if (!(opts && opts.noNet) && b.inFlight && !b.netted && Math.sign(prevY) !== Math.sign(p.y) && prevY !== 0) {
      if (Math.abs(p.x) < COURT.POST_X && p.z < netHeight(p.x) + PHYS.R) {
        // Into the tape: the ball dies and drops back on the hitter's side.
        b.netSpeed = sp;   // how hard it went in (for the sound)
        p.y = Math.sign(prevY) * 0.06;
        v.y = -v.y * 0.08; v.x *= 0.3; v.z = Math.min(v.z, 0) * 0.3;
        b.spin = 0; b.side = 0; b.netted = true;
        ev = 'net';
      }
    }
    // (past the parapet there's no deck under the ball: it drops off the roof)
    if (p.z < PHYS.R && v.z < 0 && onDeck(p.x, p.y)) {
      p.z = PHYS.R;
      if (-v.z < PHYS.SETTLE) {
        // Too slow to leave the ground again: it rolls. Without this a dead
        // ball kept "bouncing" every step, a 240 Hz buzz of bounce sounds.
        v.z = 0;
      } else {
        bounce(b);
        if (ev !== 'net') ev = 'bounce';
      }
    }
    return ev;
  }

  // Fly a ball from a launch state until it first lands. No net collision:
  // instead it reports how far above the tape it passed.
  function flight(pos, vel, spin, side) {
    const b = makeBall();
    b.pos = { ...pos }; b.vel = { ...vel }; b.spin = spin; b.side = side; b.inFlight = true;
    let netClear = null, t = 0;
    const y0 = pos.y;
    while (t < 5) {
      const prevY = b.pos.y;
      const ev = stepBall(b, PHYS.DT, { noNet: true });
      t += PHYS.DT;
      if (netClear === null && Math.sign(prevY) !== Math.sign(b.pos.y) && prevY !== 0) {
        netClear = b.pos.z - netHeight(b.pos.x);
      }
      if (ev === 'bounce') break;
    }
    if (netClear === null) netClear = Math.sign(y0) === Math.sign(b.pos.y) ? -9 : 9;
    return { land: { x: b.pos.x, y: b.pos.y }, t, netClear };
  }

  // Find x in [lo, hi] where an increasing f(x) crosses zero, by regula
  // falsi (Illinois): a handful of flights instead of a long bisection.
  // fr(x) returns { f, r }. It stops once 0 <= f < tol (or |f| < tol when
  // `either` is set), and returns the point found with its result r. When
  // there's no crossing it returns the nearer end, as a bisection would.
  function findRoot(fr, lo, hi, tol, either) {
    let A = fr(lo), B = fr(hi);
    if (A.f >= 0) return { x: lo, r: A.r };
    if (B.f < 0) return { x: hi, r: B.r };
    let a = lo, b = hi, fa = A.f, fb = B.f, last = 0;
    for (let i = 0; i < 40 && b - a > 1e-6; i++) {
      let x = (a * fb - b * fa) / (fb - fa);
      if (!(x > a && x < b)) x = (a + b) / 2;
      const X = fr(x);
      if (X.f >= 0 ? X.f < tol : either && -X.f < tol) return { x, r: X.r };
      if (X.f < 0) { a = x; fa = X.f; if (last < 0) fb /= 2; last = -1; } else { b = x; fb = X.f; B = X; if (last > 0) fa /= 2; last = 1; }
    }
    return { x: b, r: B.r };
  }

  // Find the vertical launch speed that sends a ball with horizontal speed
  // `speedH` along `dir` to land `dist` metres away (to within a centimetre),
  // clearing the net by at least `minClear`. If the net forces a higher
  // launch the ball lands longer.
  function solveLaunch(pos, dir, speedH, spin, side, dist, minClear) {
    const vx = dir.x * speedH, vy = dir.y * speedH;
    const along = (r) => (r.land.x - pos.x) * dir.x + (r.land.y - pos.y) * dir.y;
    const fly = (vz) => flight(pos, { x: vx, y: vy, z: vz }, spin, side);
    let s = findRoot((vz) => { const r = fly(vz); return { f: along(r) - dist, r }; },
      -15, Math.max(2, Math.min(20, speedH * 0.95)), 0.01, true);
    if (s.r.netClear < minClear) {
      s = findRoot((vz) => { const r = fly(vz); return { f: r.netClear - minClear, r }; },
        s.x, Math.max(s.x + 0.01, Math.min(24, speedH * 1.1)), 0.002, false);
    }
    return { vel: { x: vx, y: vy, z: s.x }, landing: s.r };
  }

  function inSingles(x, y) {
    return Math.abs(x) <= COURT.SW + PHYS.R && Math.abs(y) <= COURT.HL + PHYS.R;
  }

  // box: { side: 0|1 (whose half), sign: +1|-1 (which half of x) }
  function inServiceBox(x, y, box) {
    const inY = box.side === 0 ? (y <= 0 && y >= -COURT.SL - PHYS.R) : (y >= 0 && y <= COURT.SL + PHYS.R);
    // (the centre service line straddles x = 0 and belongs to both boxes)
    const c = COURT.LW / 2 + PHYS.R;
    const inX = box.sign > 0 ? (x >= -c && x <= COURT.SW + PHYS.R) : (x <= c && x >= -COURT.SW - PHYS.R);
    return inX && inY;
  }

  // How far (m) the edge of a ball bouncing at x, y missed the outside of the
  // nearest line: positive when out, negative (by how much of the ball was
  // still in) when in. Same call as inSingles / inServiceBox.
  function lineMargin(x, y, box) {
    const ax = box ? box.sign * x : Math.abs(x), ay = Math.abs(y);
    const x0 = box ? -COURT.LW / 2 : -Infinity, x1 = COURT.SW, y1 = box ? COURT.SL : COURT.HL;
    const past = Math.max(x0 - ax, ax - x1, ay - y1);   // beyond the outer edge of a line (<0 inside)
    return past - PHYS.R;
  }

  // ---------------- the rooftop round the court ----------------
  // The deck ends in a 1 m concrete parapet on all four sides (the drawings
  // in render.js / scene2d.js and the 3D bake put it in the same place along
  // the court; the 3D roof is wider). The parked cars stand on the deck. The
  // court being drawn tells the physics where they are (setScenery), so the
  // ball meets what you see. Only the live ball hits them (hitScenery):
  // the shot solver's flights never get that far.
  const ROOF = { EDGE: 17.5, BACK: -21.5, X: 28, WALL: 1.0, THICK: 0.3 };
  // how much of its speed into a thing the ball keeps (e), and along it (f)
  const STUFF = { wall: { e: 0.72, f: 0.85 }, car: { e: 0.5, f: 0.8 } };
  let SCENE = null;

  // A box with a profile along x for its top: { x, y, len, wid, face, prof }.
  // prof is [[u, z], ...], u metres from the end at x - face * len / 2 (a
  // car's nose, which points at the court), z the height of the top there.
  function shape(o, what) {
    const hl = o.len / 2, hw = o.wid / 2;
    return { what, x: o.x, y: o.y, face: o.face || 1, len: o.len, prof: o.prof,
      x0: o.x - hl, x1: o.x + hl, y0: o.y - hw, y1: o.y + hw, z1: Math.max(...o.prof.map((q) => q[1])) };
  }
  // the height of a shape's top above x, and its slope (dz/dx)
  function topAt(s, x) {
    const u = (x - s.x) * s.face + s.len / 2, P = s.prof;
    if (u <= P[0][0]) return { z: P[0][1], k: 0 };
    for (let i = 1; i < P.length; i++) {
      if (u <= P[i][0]) {
        const [a, b] = [P[i - 1], P[i]], k = (b[1] - a[1]) / (b[0] - a[0] || 1);
        return { z: a[1] + k * (u - a[0]), k: k * s.face };
      }
    }
    return { z: P[P.length - 1][1], k: 0 };
  }

  // cars: [{ x, y, face, len, wid, prof }]; x: the roof's half width, to the
  // inside of its side walls
  function setScenery(o) {
    const X = (o && o.x) || ROOF.X, E = ROOF.EDGE, B = ROOF.BACK, T = ROOF.THICK, W = ROOF.WALL;
    const wall = (x0, y0, x1, y1) => shape({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, len: x1 - x0, wid: y1 - y0, prof: [[0, W]] }, 'wall');
    SCENE = {
      x: X,
      things: [
        wall(-X - T, E, X + T, E + T), wall(-X - T, B - T, X + T, B),
        wall(-X - T, B - T, -X, E + T), wall(X, B - T, X + T, E + T),
        ...((o && o.cars) || []).map((c) => shape(c, 'car')),
      ],
    };
  }

  function onDeck(x, y) {
    const X = SCENE ? SCENE.x : ROOF.X;
    return y >= ROOF.BACK - ROOF.THICK && y <= ROOF.EDGE + ROOF.THICK && Math.abs(x) <= X + ROOF.THICK;
  }

  // After a step of the live ball from `from` (its position before the
  // step): did it run into a wall or a car? A wall it rebounds off; a car
  // swallows it (the ball goes out of play). This says what it hit and how
  // hard ({ what, speed, x, y, z }).
  function hitScenery(b, from) {
    if (!SCENE) setScenery(null);
    const p = b.pos, v = b.vel, R = PHYS.R;
    // (all of it is well away from the court)
    if (Math.abs(p.x) < 7.5 && p.y > -16 && p.y < 16) return null;
    for (const s of SCENE.things) {
      if (p.x < s.x0 - R || p.x > s.x1 + R || p.y < s.y0 - R || p.y > s.y1 + R || p.z > s.z1 + R) continue;
      const top = topAt(s, CT.clamp(p.x, s.x0, s.x1));
      if (p.z >= top.z + R) continue;
      // which way it came in: down onto the top, or through a side or an end
      const was = topAt(s, CT.clamp(from.x, s.x0, s.x1));
      const outX = from.x < s.x0 - R * 0.5 || from.x > s.x1 + R * 0.5, outY = from.y < s.y0 - R * 0.5 || from.y > s.y1 + R * 0.5;
      let n;
      if (from.z >= was.z + R - 1e-6 || (!outX && !outY)) {
        const l = Math.sqrt(1 + top.k * top.k);
        n = { x: -top.k / l, y: 0, z: 1 / l };
        p.z = top.z + R;
      } else if (outY && (!outX || Math.abs(v.y) * (s.x1 - s.x0) > Math.abs(v.x) * (s.y1 - s.y0))) {
        n = { x: 0, y: from.y < s.y ? -1 : 1, z: 0 };
        p.y = n.y < 0 ? s.y0 - R : s.y1 + R;
      } else {
        n = { x: from.x < s.x ? -1 : 1, y: 0, z: 0 };
        p.x = n.x < 0 ? s.x0 - R : s.x1 + R;
      }
      const vn = v.x * n.x + v.y * n.y + v.z * n.z;
      if (vn >= 0) return null;
      // A car swallows the ball (Rahul): it's gone, wherever it struck. Each
      // court parks its own kinds of car, so a rebound off one could fly
      // where another court's car would have stopped it.
      if (s.what === 'car') {
        b.active = false;
        v.x = v.y = v.z = 0;
        return { what: 'car', speed: -vn, x: p.x, y: p.y, z: p.z };
      }
      const m = STUFF[s.what];
      const tx = v.x - vn * n.x, ty = v.y - vn * n.y, tz = v.z - vn * n.z;
      v.x = tx * m.f - m.e * vn * n.x; v.y = ty * m.f - m.e * vn * n.y; v.z = tz * m.f - m.e * vn * n.z;
      b.spin *= 0.3; b.side = 0;
      return { what: s.what, speed: -vn, x: p.x, y: p.y, z: p.z };
    }
    return null;
  }

  CT.ROOF = ROOF;
  CT.setScenery = setScenery;
  CT.hitScenery = hitScenery;
  CT.onDeck = onDeck;
  CT.COURT = COURT;
  CT.PHYS = PHYS;
  CT.netHeight = netHeight;
  CT.makeBall = makeBall;
  CT.cloneBall = cloneBall;
  CT.stepBall = stepBall;
  CT.bounce = bounce;
  CT.flight = flight;
  CT.solveLaunch = solveLaunch;
  CT.findRoot = findRoot;
  CT.inSingles = inSingles;
  CT.inServiceBox = inServiceBox;
  CT.lineMargin = lineMargin;
  CT.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  CT.lerp = (a, b, t) => a + (b - a) * t;
})();
