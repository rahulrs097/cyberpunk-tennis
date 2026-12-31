// The match engine: players, serving, hitting, line calls and the CPU.
// Side 0 plays from the bottom of the screen (y < 0), side 1 from the top.
// Inputs come in through requestMove / requestToss / requestSwipe so a network
// controller can drive either side later; the CPU uses the same shot pipeline.
// The only randomness in the game is in the CPU (cpuChooseShot, cpuChooseServe, cpuHit).
(function () {
  const CT = (window.CT = window.CT || {});
  const { COURT, PHYS, clamp, lerp } = CT;

  const POWER_Z = 1.3;          // balls above this can be hit as power shots
  const CONTACT_AHEAD = 0.35;   // ideal contact point in front of the body
  // The jumping shot (ch.jump: Philosopher's forehand, Octopus's backhand).
  // Only off a high, slowish ball that has bounced, on that wing, with the
  // player set (not running, stretched or jammed) and swiping at full pace
  // with topspin: they leave the ground and drive it down hard and flat.
  // (Rahul, 2026-12-26: limited to those balls; no changing direction or
  // speeding up until they've landed and recovered.)
  const JUMP_Z = 1.5;           // met at shoulder height or higher (m), and below smash height
  const JUMP_SLOW = 21;         // the ball arriving no faster than this (m/s)
  const JUMP_PACE = 0.8;        // the swipe's pace from which it's a jump
  const JUMP_RUN = 0.3;         // share of top speed they may still be moving at
  const JUMP_TILT = 0.5;        // share of the mistiming tilt: swinging down through a ball from above leaves less up and down to get wrong (like a smash)
  const JUMP_WINDOW = 1;        // share of the usual timing window it leaves (the same: its extra pace is what makes it harder)
  const JUMP_SPEED = 1.3, JUMP_MARGIN = 0.6;   // vs a normal drive: pace, and share of its margin inside the baseline
  const JUMP_COST = 3;          // stamina, on top of a power shot's
  const JUMP_AIR = 0.3, JUMP_RECOVER = 0.3;    // seconds in the air after contact, then landing and recovering
  // A jump is a full-power hit however tired they are (Rahul, 2026-12-26),
  // but one that costs more stamina than they have left leaves them unable
  // to move for this long after landing, getting their breath back.
  const GASSED = 1;
  const JUMP_PLAN = 0.35;       // time to spare (s) automove and the CPU need to set up for one
  const JUMP_LIFT = 0.5;        // how much higher off the ground a jump meets the ball (m)
  const JUMP_Q = 1.6;
  const JUMP_GUARD = [0.7, 0.2]; // share of its error a CPU's jumping shot must still go in with: base, and more for a smarter CPU           // how much automove and the CPU prefer meeting such a ball up there
  // What a mistimed groundstroke or volley does, per timing window it is off
  // (computeShot). The tilt grows with its square, so a small error is
  // forgiven and a big one isn't. Set with full-pace swipes, so that a player
  // with average timing misses them long, into the net and wide.
  const MISS_TILT = 1 * Math.PI / 180;   // radians up (early) or down (late), at one window off
  const VOLLEY_TILT = 0.4;      // share of it on a volley, which is a punch and not a rising swing
  const SWING_RISE = 6.6;       // m/s: how fast a racket is rising as it meets the ball (measured: jssm.org, 16, 505)
  const MISS_DRIFT = 0.5;       // share of a serve's or a lob's sideways drift
  const MISS_PACE = 0.2;        // share of their loss of pace
  const OUTER = 2.5;            // a swipe more than this many windows off whiffs
  // Mistiming is judged by how far the ball is from where it should be met,
  // not by the time: the same 50 ms off is a short way from a slow ball and
  // a long way from a fast one. So a rally ball's window is its character's
  // window (set for a ball at SPEED_REF) times SPEED_REF over the ball's
  // speed, with no limit: a rocket serve really is that hard to get back.
  // (Not the serve itself: its toss is timed to the top.)
  const SPEED_REF = 12;         // m/s at contact: a typical rally ball, which keeps the window it had before
  // The CPU's own misses were already set for balls in this range (more
  // against pace, fewer on easy balls: up to 24 m/s), so only past it does
  // the rule add to them.
  const CPU_SPEED_WIN = [0.5, 2];
  const GUESS_LEAD = 0.4;       // how long before the opponent hits a Pro CPU sets off on a guess (s)
  const GUESS_STEP = 1.6;       // and how far it leans that way (m)
  // Philosopher's drop volley (ch.dropVolley): a short backspin swipe (depth
  // under DROP_DEPTH) within DROP_REACH of the net lands DROP_PAST beyond it,
  // DROP_CLEAR over the tape, with enough backspin (DROP_SPIN) to check. (m)
  const DROP_DEPTH = 0.35, DROP_REACH = 6, DROP_PAST = 1.5, DROP_CLEAR = 0.25, DROP_SPIN = -0.5;
  // It takes touch: so slow a ball, mistimed, tilts this many times further.
  const DROP_TILT = 3;
  const CARRY = 0.8, CARRY_SPARE = 1.12;   // the least pace a soft shot is hit with: steepest lift, and what it has to spare
  const FLOAT_SLACK = 0.1, FLOAT_CLEAR = 1.7;   // a defensive float: time to spare below which it's played (s), and height over the net (m)
  // The shoelace volley: a ball dipping at someone still on the way in to the
  // net when it was hit. (Already there, there's time to step up to it.)
  const LOW_VOLLEY = 0.6;       // share of its speed it keeps at 0.3 m (all of it from 1 m up)
  const LOW_TILT = 1;           // share of MISS_TILT it gets: scooped up, not punched
  const LOW_WINDOW = 0.4;       // and share of the usual timing window it leaves at 0.4 m or lower (all of it from 0.8 m up)
  const FINISH_ERR = 0.6;       // share of its usual mistiming on a volley or smash it means to finish with (a punch, not a full swing)
  const RUSHED = 18, BLOCK = 0.2;   // a volleyer can't do much with a ball coming faster than this (m/s), least of all a low one: how often it still tries to finish
  const PATIENCE = 7;           // shots of its own before a thinking CPU starts forcing a long rally
  const TURN_ROOM = 0.1;        // and how much more than that an attacking guess must leave itself (s)
  const WRONG_FOOT = 0.15;      // time lost turning round after a wrong guess (s)
  const DROP_EDGE = 2;          // see dropRoom
  const STEP_IN_Q = 1.5;        // how much a CPU that steps in for a drop shot (tactics.stepIn) prefers a ball inside the court: see cpuPlan
  const GUESS_AFTER = 3;        // shots it needs to have seen first
  const HABIT = 0.45;           // how one-sided their hitting has to be to count as a habit
  const STRICT = 0.2;           // and how much more so before a good reader (tactics.read) trusts it
  const PULLED_WIDE = 2.5;      // an opponent this far off the middle has left a side open (m)
  const DRIVE_SET = 19, DRIVE_RUN = 15;   // a good drive's average speed to the baseline, set and on the run (m/s)
  const OPEN_FROM = 0.8;        // this far off the middle, there is an open side (m)
  const REACT = 0.24;           // split-step: seconds before an auto-moving player can react to a shot
  // Until it has reacted to a shot the CPU can only block a ball that comes
  // at its body (within BLOCK_REACH m); its full reach comes back over the
  // next REACH_ARM seconds as it gets the racket across. A smash from the
  // net is on it before it has reacted, so only one hit at it comes back.
  const BLOCK_REACH = 0.5;
  const REACH_ARM = 0.2;
  // Stretch and the lunge, as formulas (Rahul, 2026-12-29).
  // A ball met d m to the side, with reach R, counts as
  //   STRETCH_K * ((d - 0.6R) / 0.4R)^2   timing windows more off
  // beyond 0.6R (none nearer). In the last FRAME m of reach it comes off the
  // frame and goes wide: a forced error, sprayed FRAME_SPRAY m/s sideways
  // from just inside that zone to the very end of the reach.
  const STRETCH_FROM = 0.6, STRETCH_K = 1, FRAME = 0.05, FRAME_SPRAY = [4, 9];
  // The lunge is a last step, not a teleport: up to LUNGE_MAX m further
  // sideways than running gets them, at LUNGE_V m/s, so with t s to go it
  // covers at most min(LUNGE_MAX, LUNGE_V * t): a slow ball can be lunged at
  // further than a fast one. Groundstrokes and volleys alike. It aims to meet
  // the ball at LUNGE_AT of reach; one it can't fully make up is still met
  // if it's within reach, maybe on the frame. With q = lunge length /
  // LUNGE_MAX, the shot counts LUNGE_K * q windows more off (which the CPU
  // can't plan for).
  // Then they stop, planted for LUNGE_REC[0] + LUNGE_REC[1] * q s while they
  // get their feet back, and start running again from a standstill. It
  // costs LUNGE_COST * q stamina.
  const LUNGE_MAX = 0.8, LUNGE_V = 3.5, LUNGE_T = LUNGE_MAX / LUNGE_V, LUNGE_AT = 0.9;
  const LUNGE_K = 0.6, LUNGE_REC = [0.15, 0.3], LUNGE_COST = 3;
  const lunging = (g, p) => g.time <= p.lungeUntil;
  // Choosing its shot, the CPU allows for only this share of how awkward a
  // stretched, jammed or running ball is to hit, so at full stretch it
  // sometimes misses (a forced error) rather than always finding a safe reply.
  const STRETCH_SEEN = 0.6;
  // An attacking shot (cpuAttack) only has to survive this share of the
  // CPU's error, not the 0.4-0.7 of a safe go-for: it goes for its winners
  // and sometimes misses them (Rahul, 2026-12-28: the CPU should be more
  // aggressive).
  const ATTACK_GUARD = 0.1;
  const ACCEL = 8;              // m/s² from a standstill to top speed
  const AIM_FULL = 0.6;         // a swipe this many radians off straight aims at the sideline
  const NET_ZONE = 7.5;
  const NO_NET = { noNet: true };
  // A lob is a slow swipe: its timing is judged up to LOB_LEAD seconds before
  // the finger lifts (input.lead), and it forgives LOB_EASE times as much mistiming.
  const LOB_LEAD = 0.18;
  const LOB_EASE = 1.5;
  const OVERHIT = 0.3;          // input.over from which the shot callout says Overhit
  const EASY = 0.6;             // share of the CPU's mistiming that an easy ball takes away
  // A smart CPU only follows a ball in when it had this much more time (s) to set up for it.
  const BASELINER_ZONE = 8;     // how close in (m) a CPU that never approaches must be to stay at the net: drawn in by a drop shot, he stays to finish
  const APPROACH_SLACK = 0.3;
  const MIDDLE = COURT.SW / 3;  // the middle third of the court (m from the centre line), as charters call it
  const BACK_HALF = (COURT.SL + COURT.HL) / 2;   // where the back half of the backcourt starts (m from the net)
  const NET_COVER = 3.2;        // how far off the net (m) a player at the net stands
  const LOB_COVER = 1.3;        // how much further back (m) a smart CPU stands against someone who lobs it
  const NET_COMMIT = 10.5;      // a player coming in keeps coming from inside this far from the net
  const BISECT = 0.12;          // (a CPU) how far past the middle it recovers, as a share of how wide its shot lands
  // Recovering, an auto-moving player stands on the bisector of the replies
  // the opponent can make: the line from where they'll meet the ball through
  // the middle of this court REPLY_D (m) from the net. (Pros on Hawk-Eye
  // stand on that bisector, within about 0.9 m; this depth fits the spread
  // of the game's own replies.)
  const REPLY_D = 9;
  // Returners stand up to SECOND_IN (m) further in for a second serve, the
  // more so the slower this server's second serves have been than their
  // first ones: all the way at SECOND_GAP (km/h) slower, the pros' usual gap
  // (Hawk-Eye: they meet first serves about 1 m behind the baseline, seconds
  // on it). Against a server who goes as big on the second, they stay back.
  const SECOND_IN = 1;
  const SECOND_GAP = 30;
  const SERVE_READ = 3;         // serves into a box before a CPU returner starts reading where they go
  const CPU_EARLY = 0.5;        // share of the CPU's mistimed shots that are early rather than late
  // Auto-moving players still run at a ball landing this far (m) out, and let it go.
  const CHASE_OUT = 1;
  // Between points you get back this share of what you're missing (more at a
  // changeover), so long rallies leave you tired for the next few points.
  const STAMINA_POINT = 0.3;
  const STAMINA_CHANGEOVER = 0.6;
  const SET_BREAK_REST = 0.5;   // share of the hard spend a set break gives back
  const STAMINA_STILL = 0.4;     // per second standing still mid-rally
  const STAMINA_SWING = 0.4;     // every shot
  // An online guest's swipe arrives a round trip after they saw the ball, so
  // the host waits this long (s) past the guest's latest swing before calling
  // a ball the guest was about to hit a winner.
  const LAG_ALLOW = 0.3;
  // How long (wall seconds) the guest keeps its own predicted shot while the
  // host's snapshots still show the ball before it, before giving up on it.
  const PREDICT_HOLD = 1;
  // Online, the ball as drawn (g.view): while a ball waits at the far
  // player's racket for their swipe to arrive it runs at this share of its
  // speed, and when the real ball jumps (a late shot arriving) the drawn one
  // glides onto it over about this many seconds instead.
  const VIEW_SLOW = 0.12;
  // The guest's swipe reaches the host a round trip late, so the host plays
  // the shot on from where it would be by now, which leaves the host that
  // much less time to see it coming. The guest's shots give some of that
  // back: the ball stays on the racket this long (game seconds) before it
  // flies, on both phones.
  const SHOT_SHARE = 0.08;
  const VIEW_GLIDE = 0.15;
  // A guest shot the host plays on from a moment ago is drawn from the racket
  // at this many times its speed until it has caught up, instead of jumping.
  const VIEW_WARP = 1.7;

  // Seconds to run `dist` metres from a standstill at top speed `sp`.
  function runTime(dist, sp) {
    const dA = (sp * sp) / (2 * ACCEL);
    return dist < dA ? Math.sqrt((2 * dist) / ACCEL) : (dist - dA) / sp + sp / ACCEL;
  }
  // running back towards your own baseline is slower than running forwards
  const backF = (uy, fwd) => 1 - 0.35 * Math.max(0, -uy * fwd);
  const fwdOf = (side) => (side === 0 ? 1 : -1);
  const rand = (a, b) => a + Math.random() * (b - a);   // CPU shot selection only

  function createPlayer(side, ch) {
    return {
      side, fwd: fwdOf(side), ch,
      x: 0, y: -fwdOf(side) * ch.home, tx: 0, ty: -fwdOf(side) * ch.home,
      stamina: 100, cap: 100, run: 0, rest: 0, streak: 0,
      swing: -1, swingWing: 'fh', moving: false, anim: side * 1.7,
      prevRel: null, cross: null, pending: null, plan: null,
      v: 0, dirX: 0, dirY: 0, reactUntil: 0, guess: 0, from: 0, speedF: 1, jumpAt: -1, gassedUntil: 0,
    };
  }

  function createGame(opts) {
    const g = {
      timeScale: opts.timeScale || 0.62,
      time: 0,
      wall: 0,
      acc: 0,
      players: [createPlayer(0, CT.CHARACTERS[opts.p0]), createPlayer(1, CT.CHARACTERS[opts.p1])],
      control: opts.control || ['human', 'cpu'],
      autoMove: opts.autoMove || [false, false],
      ball: CT.makeBall(),
      match: opts.resume ? opts.resume.match : CT.createMatch(opts.firstServer != null ? opts.firstServer : 0, opts.format),
      phase: 'preServe',
      phaseWall: 0,
      peakT: null,
      serveBox: null,
      lastHitT: -1,
      marks: [],
      trail: [],
      events: [],
      onEvent: opts.onEvent || (() => {}),
      lastShot: null,
      // A remote copy (the guest's phone in an online match) only moves the
      // ball and players between the host's snapshots; the host owns the rules.
      remote: !!opts.remote,
      // seconds a human server gets to start their toss (online matches);
      // null = no clock
      serveClock: opts.serveClock || null,
      serveWait: 0,
      // scales the CPU's timing errors: lower = a stronger CPU
      cpuErr: opts.cpuErr || 1,
      // the same for a hard-hit ball (see cpuTimingError); null = cpuErr
      cpuErrFast: opts.cpuErrFast || null,
      // how fast the CPU reads a shot, and how far it shades its recovery
      // towards the side the opponent can angle it to (both rise with level)
      cpuReact: opts.cpuReact || REACT,
      cpuCover: opts.cpuCover || 0.15,
      // the CPU's legs, and how hard and deep it hits (1 = full; lower levels
      // run slower and leave shorter, softer balls to attack)
      cpuSpeed: opts.cpuSpeed || 1,
      cpuPace: opts.cpuPace || 1,
      cpuDepth: opts.cpuDepth || 1,
      // how often the CPU goes for a winner off an easy ball (0 = never)
      cpuAttack: opts.cpuAttack || 0,
      // how much the CPU thinks: plays patterns, learns your weak wing and
      // habits during the match, uses touch shots and plays to the score
      // (0 = not at all, 1 = fully)
      cpuSmart: opts.cpuSmart || 0,
      // what each side has shown so far: shots and errors per wing, and
      // points spent at the net (the CPU reads the other side's)
      scout: [0, 1].map(() => ({ fh: { n: 0, err: 0 }, bh: { n: 0, err: 0 }, points: 0, net: 0, vsNet: 0, lobs: 0, serve: newServeScout() })),
      // Tutorial drills: side 1 is a ball machine ('feeder' control) that feeds
      // side 0 and never returns. Each rep ends at the first bounce with a
      // 'drill' event instead of a point. { serve: true } = side 0 serves.
      drill: opts.drill || null,
    };
    g.players.forEach((p, i) => { if (g.control[i] === 'cpu') p.speedF = g.cpuSpeed; });
    // A match picked up again (saveState) carries on from the point after
    // the last one played, with the legs and the scouting it had
    const r = opts.resume;
    if (r) {
      // The cap (the striped hard spend) is worked out from the metres run
      // each step, so the run comes back too or the next step undoes it.
      // (A save from before the run was kept: take it from the cap.)
      // (and the metres the set breaks gave back: none before best of 3)
      r.stamina.forEach(([st, cap, run, rest], i) => {
        const p = g.players[i];
        p.stamina = st; p.cap = cap; p.run = run !== undefined ? run : (100 - cap) / p.ch.capDrain;
        p.rest = rest !== undefined ? rest : 0;
      });
      g.scout = r.scout;
      g.lastGames = r.lastGames;
    }
    startPoint(g, !r);
    return g;
  }

  // What resuming a match needs (see opts.resume), taken between points
  function saveState(g) {
    return {
      match: JSON.parse(JSON.stringify(g.match)),
      stamina: g.players.map((p) => [p.stamina, p.cap, p.run, p.rest]),
      scout: JSON.parse(JSON.stringify(g.scout)),
      lastGames: g.lastGames,
    };
  }

  // Is this a match's score, as match.js keeps it? It comes from storage or
  // from the other phone, so it could be anything.
  // (matches from before match formats have no format, sets or setLog: one set)
  function validMatch(m) {
    const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
    const pair = (a, hi) => Array.isArray(a) && a.length === 2 && a.every((v) => int(v, 0, hi));
    if (!m || typeof m !== 'object' || typeof m.over !== 'boolean') return false;
    if (!pair(m.games, 7) || !pair(m.points, 999)) return false;
    if (!int(m.server, 0, 1) || !int(m.tbFirstServer, 0, 1) || typeof m.tiebreak !== 'boolean' || !Array.isArray(m.log)) return false;
    if (m.format !== undefined && !CT.MATCH_FORMATS.includes(m.format)) return false;
    // (nobody has all the sets they need until it's over)
    if (m.sets !== undefined && !pair(m.sets, (m.format === 'bo3' ? 2 : 1) - (m.over ? 0 : 1))) return false;
    return m.setLog === undefined || (validSets(m.setLog) && m.setLog.length === (m.sets ? m.sets[0] + m.sets[1] : 0));
  }
  // finished sets: [games, games] each, or with the tiebreak's points too
  const validSets = (a) => Array.isArray(a) && a.length <= 3 &&
    a.every((x) => Array.isArray(x) && (x.length === 2 || x.length === 4) && x.every((v) => Number.isInteger(v) && v >= 0 && v <= 999));

  // Is this (from storage, so it could be anything: an older build's, cut
  // short, or edited) a saved CPU match that can be picked up? `s` is
  // { p0, p1, level, game: saveState(), tracker }.
  function validSave(s) {
    const pair = (a, ok) => Array.isArray(a) && a.length === 2 && a.every(ok);
    const wing = (w) => !!w && Number.isFinite(w.n) && Number.isFinite(w.err);
    if (!s || typeof s !== 'object' || !s.game || typeof s.game !== 'object') return false;
    if (!own(CT.CHARACTERS, s.p0) || !own(CT.CHARACTERS, s.p1) || !own(CT.CPU_LEVELS, s.level)) return false;
    if (!validMatch(s.game.match) || s.game.match.over) return false;
    // [stamina, cap, metres run, metres given back by set breaks] (older
    // saves: no run, or no set breaks)
    const legs = (p) => Array.isArray(p) && p.length >= 2 && p.length <= 4 && pair(p.slice(0, 2), (v) => Number.isFinite(v) && v >= 0 && v <= 100) &&
      p.slice(2).every((v) => Number.isFinite(v) && v >= 0) && (p.length < 4 || p[3] <= p[2]);
    if (!pair(s.game.stamina, legs)) return false;
    if (!pair(s.game.scout, (sc) => !!sc && wing(sc.fh) && wing(sc.bh) && Number.isFinite(sc.points) && Number.isFinite(sc.net) &&
      (sc.aim == null || ['fh', 'bh', 'open'].every((k) => sc.aim[k] && Number.isFinite(sc.aim[k].n) && Number.isFinite(sc.aim[k].u))))) return false;
    return s.game.lastGames == null || Number.isFinite(s.game.lastGames);
  }
  const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);

  // CPU sides always run themselves; a human side does when automove is on.
  // A tap still overrides the run until the next shot.
  function autoMoves(g, side) { return g.control[side] === 'cpu' || !!g.autoMove[side]; }

  function emit(g, type, data) { g.onEvent(type, data || {}); }
  // Where a player's rally shots have been landing, recent ones counting most:
  // for each wing (u: -1 one sideline, +1 the other), and how often they go
  // away from where the opponent stood (open: +1 always, -1 always behind them).
  const newAimScout = () => ({ fh: { n: 0, u: 0 }, bh: { n: 0, u: 0 }, open: { n: 0, u: 0 } });
  const noteAim = (a, u) => { a.u += (clamp(u, -1, 1) - a.u) * (a.n ? 0.3 : 1); a.n++; };
  const newServeScout = () => ({ deuce: { n: 0, u: 0 }, ad: { n: 0, u: 0 } });
  function staminaF(p) { return p.stamina / 100; }
  // Tired legs: top speed falls to 78% on empty (55% until 1.18.2; Rahul,
  // 2026-12-30, halved the power and speed lost to tiredness so a long set
  // doesn't slow to a slog).
  function moveSpeed(p) { return p.ch.speed * p.speedF * (0.78 + 0.22 * staminaF(p)); }

  // ---------------- point setup ----------------
  // keepClock: a re-toss, which doesn't restart the serve clock
  function startPoint(g, fresh, keepClock) {
    const m = g.match;
    const server = CT.currentServer(m);
    const recv = 1 - server;
    const deuce = CT.deuceSide(m);
    if (g.drill) { startRep(g); return; }
    const S = g.players[server], Rp = g.players[recv];
    const rs = deuce ? 1 : -1;                    // + = server's right
    S.x = S.fwd * rs * 0.7; S.y = -S.fwd * (COURT.HL + 0.3);
    const boxSign = deuce ? Rp.fwd : -Rp.fwd;     // receiver's deuce box is on their right
    Rp.x = boxSign * Rp.ch.returnX; Rp.y = -Rp.fwd * (Rp.ch.returnDepth - (m.firstServe ? 0 : secondIn(g, server)));
    // A thinking CPU stands where this server has been serving to this box:
    // further out against a wide server, nearer the middle against the T.
    if (g.control[recv] === 'cpu') {
      const sv = (g.scout[server].serve || newServeScout())[deuce ? 'deuce' : 'ad'];
      if (sv.n >= SERVE_READ) Rp.x += boxSign * clamp(g.cpuSmart * 0.7 * (sv.u - COURT.SW / 2), -1, 1);
    }
    // A short breather between points; a proper rest at the changeover
    // (after every odd game). Never above the cap. This is all the rest there
    // is between points: standing around before serving doesn't add to it.
    // (games counted over the whole match; a set break is a rest too, and in
    // a tiebreak the players change ends after every six points)
    const setGames = m.games[0] + m.games[1];
    const gamesPlayed = (m.setLog || []).reduce((n, s) => n + s[0] + s[1], 0) + setGames;
    const tbPts = m.tiebreak ? m.points[0] + m.points[1] : 0;
    const newSet = gamesPlayed !== g.lastGames && setGames === 0 && !fresh;
    const changeover = (gamesPlayed !== g.lastGames && setGames % 2 === 1) || newSet || (tbPts > 0 && tbPts % 6 === 0);
    g.lastGames = gamesPlayed;
    // The set break gives back half of the hard spend (the striped cap) run
    // up so far: without it, the third set of a best of 3 was played on the
    // 45% floor.
    if (newSet) for (const p of g.players) {
      p.rest += (p.run - p.rest) * SET_BREAK_REST;
      p.cap = Math.max(45, 100 - (p.run - p.rest) * p.ch.capDrain);
    }
    for (const p of g.players) {
      p.tx = p.x; p.ty = p.y; p.swing = -1; p.pending = null; p.plan = null;
      p.cross = null; p.prevRel = null; p.guess = 0; p.streak = 0; p.v = 0; p.braking = false; p.atNet = false; p.netSpot = null; p.jumpAt = -1; p.gassedUntil = 0; p.lungeFrom = 0; p.lungeUntil = -1; p.recoverUntil = -1; p.lungeQ = 0; p.lungeSide = 1; p.lungeX = 0; p.lungeV = 0;
      p.pattern = null; p.shotN = 0; p.lastTx = 0; p.seenAtNet = false; p.parked = false;
      if (!fresh) p.stamina = Math.min(p.cap, p.stamina + (p.cap - p.stamina) * (changeover ? STAMINA_CHANGEOVER : STAMINA_POINT));
    }
    g.serveBox = { side: recv, sign: boxSign };
    g.server = server;
    g.ball = CT.makeBall();
    g.trail = [];
    g.phase = 'preServe';
    g.phaseWall = 0;
    g.peakT = null;
    g.peakBall = null;
    g.held = null;
    g.shots = 0;
    g.lineM = null;
    if (!keepClock) g.serveWait = 0;
    emit(g, 'serveReady', { server, first: m.firstServe });
  }

  // How much further in (m) to stand for this server's second serve.
  function secondIn(g, server) {
    const sp = g.scout[server].pace;
    return sp && sp.fn && sp.sn ? SECOND_IN * clamp((sp.f - sp.s) / SECOND_GAP, 0, 1) : 0;
  }

  // A tutorial rep: the player serves, or waits on the baseline for a feed.
  function startRep(g) {
    const m = g.match, P = g.players[0], F = g.players[1];
    m.server = 0; m.firstServe = true;
    for (const p of g.players) {
      p.swing = -1; p.pending = null; p.plan = null; p.cross = null; p.prevRel = null;
      p.streak = 0; p.v = 0; p.atNet = false; p.netSpot = null; p.stamina = 100; p.cap = 100; p.jumpAt = -1; p.gassedUntil = 0; p.lungeFrom = 0; p.lungeUntil = -1; p.recoverUntil = -1; p.lungeQ = 0; p.lungeSide = 1; p.lungeX = 0; p.lungeV = 0;
    }
    F.x = 0; F.y = 11; F.tx = F.x; F.ty = F.y;
    g.server = g.drill.serve ? 0 : 1;
    g.ball = CT.makeBall();
    g.trail = [];
    g.peakT = null; g.peakBall = null; g.held = null; g.serveWait = 0;
    g.phaseWall = 0;
    const deuce = (g.drill.reps || 0) % 2 === 0;
    if (g.drill.serve) {
      P.x = (deuce ? 1 : -1) * 0.7; P.y = -(COURT.HL + 0.3);
      g.serveBox = { side: 1, sign: deuce ? -1 : 1 };
      g.phase = 'preServe';
    } else if (g.drill.feed === 'return') {
      // the ball machine serves (from the baseline, deuce and ad in turn)
      g.server = 1;
      F.x = F.fwd * (deuce ? 1 : -1) * 0.7; F.y = -F.fwd * (COURT.HL + 0.3); F.tx = F.x; F.ty = F.y;
      const boxSign = deuce ? P.fwd : -P.fwd;
      P.x = boxSign * P.ch.returnX; P.y = -P.fwd * P.ch.returnDepth;
      g.serveBox = { side: 0, sign: boxSign };
      g.phase = 'preServe';
    } else {
      // volley and smash drills start at the net
      const net = g.drill.feed === 'volley' || g.drill.feed === 'smash';
      P.x = 0; P.y = net ? -3.6 : -P.ch.home;
      P.atNet = net;
      g.phase = 'feed';
    }
    P.tx = P.x; P.ty = P.y;
    emit(g, 'serveReady', { server: g.server, first: true });
  }

  // The ball machine feeds an easy ball to the player's `wing` side (out
  // wide with drill.far, so the player has to run to it): a
  // groundstroke by default, a ball to volley out of the air (feed 'volley'),
  // a short lob to smash (feed 'smash'), or a high kicker to jump into
  // (feed 'jump'). (The first two reach a player at the net
  // at the right height: about waist high, and about 2.7 m.)
  function feedBall(g) {
    const P = g.players[0], F = g.players[1], feed = g.drill.feed;
    // (wing 'mix' alternates forehand and backhand feeds)
    const wing = g.drill.wing === 'mix' ? ((g.drill.reps || 0) % 2 ? 'bh' : 'fh') : g.drill.wing || 'fh';
    g.drill.cur = wing;
    const side = wing === 'fh' ? 1 : -1;
    // Practice (drill.vary) mixes it up like a match ball: the machine moves
    // along its baseline, and each feed has its own pace, depth, height,
    // spin and distance out to the wing. (Like the CPU's, the machine's shot
    // choice is the only randomness.) The tutorial's lessons stay the same easy ball.
    const vary = !!g.drill.vary;
    F.x = vary ? rand(-3, 3) : 0;
    const b = CT.makeBall();
    b.pos = { x: F.x, y: F.y - 0.5, z: 1.0 };
    b.active = true; b.inFlight = true; b.bounces = 1;
    g.ball = b;
    g.phase = 'rally';
    let input;
    if (!vary) {
      // (drill.far: out wide, past the player's reach, to run for)
      const landX = g.drill.far ? side * 3.3 : clamp(P.x + side * 0.9, -3, 3);
      input = feed === 'volley' ? { aim: 0, landX, pace: 0.2, spinDir: 1, curve: 0, depth: 0.45, clear: 0.6 }
        : feed === 'smash' ? { aim: 0, landX: P.x, pace: 0, spinDir: 1, curve: 0, depth: 0.32, lob: true }
        // a high, slow, deep looper that kicks up to shoulder height: one
        // to jump into (the tutorial feeds it to the player's jumping wing)
        : feed === 'jump' ? { aim: 0, landX, pace: 0.1, spinDir: 1, curve: 0, depth: 0.9, clear: 3 }
        : { aim: 0, landX, pace: 0.2, spinDir: 1, curve: 0, depth: 0.75, clear: 0.6 };
    } else if (feed === 'volley') {
      input = { aim: 0, landX: clamp(P.x + side * rand(0.4, 2.2), -3.4, 3.4), pace: rand(0.15, 0.55), spinDir: Math.random() < 0.7 ? 1 : -1,
        curve: rand(-0.2, 0.2), depth: rand(0.4, 0.5), clear: rand(0.4, 0.8) };
    } else if (feed === 'smash') {
      input = { aim: 0, landX: clamp(P.x + rand(-1.6, 1.6), -3, 3), pace: 0, spinDir: 1, curve: 0, depth: rand(0.26, 0.42), lob: true };
    } else if (feed === 'jump') {
      input = { aim: 0, landX: clamp(P.x + side * rand(0.4, 2.6), -3.6, 3.6), pace: rand(0, 0.25), spinDir: 1,
        curve: rand(-0.2, 0.2), depth: rand(0.82, 0.95), clear: rand(2.6, 3.8) };
    } else {
      input = { aim: 0, landX: clamp(P.x + side * rand(0.5, 3.8), -3.9, 3.9), pace: rand(0.1, 0.7), spinDir: Math.random() < 0.75 ? 1 : -1,
        curve: rand(-0.3, 0.3), depth: rand(0.45, 0.95), clear: rand(0.4, 1.1) };
    }
    // a varied feed that would miss the court is eased off until it lands in
    let shot = computeShot(g, F, input, 0);
    for (let i = 0; vary && i < 6; i++) {
      const land = CT.flight(shot.pos, shot.vel, shot.spin, shot.side).land;
      if (land && CT.inSingles(land.x, land.y) && land.y < -0.5) break;
      input = { ...input, pace: Math.max(0, input.pace - 0.12), clear: 0.6, landX: input.landX * 0.85 };
      shot = computeShot(g, F, input, 0);
    }
    applyShot(g, F, shot);
  }

  function drillEnd(g, ok, text, at) {
    if (g.phase === 'pointOver') return;
    g.drill.reps = (g.drill.reps || 0) + 1;
    g.held = null;
    g.phase = 'pointOver';
    g.phaseWall = 0;
    for (const p of g.players) p.pending = null;
    // (a fed ball that went by out of the player's reach: no swipe could have
    // made it, so the tutorial doesn't show them one)
    const p0 = g.players[0], c = p0.cross;
    const outOfReach = text === 'Missed' && !!c && c.t >= g.lastHitT && !reachedAt(p0, c);
    emit(g, 'drill', { ok, text, x: at ? at.x : null, y: at ? at.y : null, shot: g.lastShot && g.lastShot.side === 0 ? g.lastShot : null, outOfReach });
  }

  function requestToss(g, side) {
    if (g.phase !== 'preServe' || g.server !== side) return false;
    const S = g.players[side];
    const b = g.ball;
    b.pos = { x: S.x + S.fwd * 0.25, y: S.y + S.fwd * 0.35, z: 1.5 };
    b.vel = { x: 0, y: 0, z: 5.3 };
    b.spin = 0; b.side = 0;
    b.active = true; b.inFlight = false; b.bounces = 0; b.lastHitter = -1;
    g.phase = 'toss';
    g.phaseWall = 0;
    g.peakT = null;
    g.peakBall = null;
    emit(g, 'toss', { side });
    return true;
  }

  function requestMove(g, side, x, y) {
    const p = g.players[side];
    if (g.phase === 'matchOver') return;
    if ((g.phase === 'preServe' || g.phase === 'toss') && g.server === side) return;
    p.braking = false;
    p.tx = clamp(x, -7.5, 7.5);
    const f = clamp(p.fwd * y, -15.6, -0.7);
    p.ty = p.fwd * f;
    // Asking for a spot near the net means coming in: automove keeps heading
    // there after the next shot instead of drifting back to the baseline,
    // until they volley from there (see applyShot).
    p.netSpot = -f < NET_ZONE ? { x: p.tx, y: p.ty } : null;
    if (p.netSpot) p.atNet = true;
  }

  // ---------------- hitting ----------------
  function windowFor(p, wing) {
    return p.ch.window[wing] * (0.55 + 0.45 * staminaF(p));
  }
  // The share of the window a ball going at `v` m/s leaves (see SPEED_REF).
  function speedWindow(v) {
    return Number.isFinite(v) ? SPEED_REF / Math.max(v, 1) : 1;
  }
  // (along the ground: how fast it rises or drops through the hitting zone
  // already tilts a mistimed shot, see computeShot)
  function ballSpeed(b) {
    return b ? Math.hypot(b.vel.x, b.vel.y) : NaN;
  }

  // How much earlier than the finger lifted a swipe's timing counts from.
  function swingLead(input) {
    return input && input.lob && Number.isFinite(input.lead) ? clamp(input.lead, 0, LOB_LEAD) : 0;
  }
  // The widest timing window p has for this swipe (more for a lob), for a
  // ball going at `v` m/s where it's met (unknown: as for a typical one).
  function outerWindow(p, input, v) {
    return OUTER * Math.max(windowFor(p, 'fh'), windowFor(p, 'bh')) * (input && input.lob ? LOB_EASE : 1) * speedWindow(v);
  }

  function canReach(g, p) {
    const b = g.ball;
    return Math.abs(b.pos.x - p.x) <= p.ch.reach &&
      b.pos.z <= p.ch.maxZ &&
      Math.abs(p.fwd * (b.pos.y - p.y)) <= 2.8;
  }

  // How far to the side the CPU can get its racket to right now.
  function cpuReach(g, p) {
    return lerp(BLOCK_REACH, p.ch.reach, clamp((g.time - p.reactUntil) / REACH_ARM, 0, 1));
  }

  function incomingTo(g, p) {
    const b = g.ball;
    return g.phase === 'rally' && b.active && b.inFlight && !b.netted &&
      b.lastHitter !== p.side && !(b.isServe && b.bounces === 0);
  }
  // A ball p can swing at now: an incoming one, or a serve on its way to
  // them that hasn't bounced yet (a swipe at that is early, not ignored).
  function swingable(g, p) {
    const b = g.ball;
    return incomingTo(g, p) || (g.phase === 'rally' && b.active && b.inFlight && !b.netted &&
      b.lastHitter !== p.side && b.isServe && b.bounces === 0);
  }
  // Could p reach the ball where it crossed their contact plane (p.cross)?
  const reachedAt = (p, c) => Math.abs(c.x - c.px) <= p.ch.reach && c.z <= p.ch.maxZ;

  // Seconds of game time until the ball crosses p's contact plane, or null.
  function predictCross(g, p, maxT) {
    const b = CT.cloneBall(g.ball);
    const plane = p.fwd * p.y + CONTACT_AHEAD;
    let prev = p.fwd * b.pos.y - plane, t = 0, bounces = b.bounces;
    while (t < maxT) {
      const ev = CT.stepBall(b, PHYS.DT);
      t += PHYS.DT;
      if (ev === 'net') return null;
      if (ev === 'bounce') { bounces++; if (bounces >= 2) return null; }
      const rel = p.fwd * b.pos.y - plane;
      if (prev > 0 && rel <= 0) {
        if (g.ball.isServe && bounces === 0) return null;
        return { t, x: b.pos.x, y: b.pos.y, z: b.pos.z, v: ballSpeed(b), bounced: bounces > 0 };
      }
      prev = rel;
    }
    return null;
  }

  // Where a swipe `aim` radians off straight sends the ball across the far
  // court, judged from a first-person view `cam` ({ x, y, yaw }): straight
  // goes where the middle of the screen looks, not to the middle of the
  // court, and AIM_FULL off that goes a court's half-width further across.
  // Undefined if the view isn't facing the far court.
  function viewAim(cam, fwd, aim) {
    const dy = Math.cos(cam.yaw) * fwd;
    if (dy < 0.3) return undefined;
    const ahead = cam.x + Math.sin(cam.yaw) * (fwd * (COURT.HL - 2) - cam.y) / Math.cos(cam.yaw);
    return ahead + fwd * (COURT.SW - 0.45) * clamp(aim / AIM_FULL, -1, 1);
  }

  // How much p was still on the way in to the net when the opponent hit
  // (0: there already, 1: well behind the volleying spot).
  function comingIn(p) { return clamp(((p.from || 0) - 4) / 1.5, 0, 1); }

  // Build launch parameters for p hitting the ball where it is now.
  // input: { aim (rad, + = hitter's right), pace 0..1, over 0..1, spinDir ±1, curve -1..1,
  //          depth 0..1, landX (world x to aim at; the CPU's alternative to aim),
  //          smash ({ aim, landX } used instead if it turns out to be an overhead) }
  function computeShot(g, p, input, err) {
    const ch = p.ch, b = g.ball, f = staminaF(p), fwd = p.fwd;
    const pos = { x: b.pos.x, y: b.pos.y, z: Math.max(b.pos.z, 0.08) };
    const isServe = g.phase === 'toss';
    const lunged = !isServe && lunging(g, p);
    const localX = (pos.x - p.x) * fwd;
    const wing = isServe ? 'fh' : (localX >= -0.05 ? 'fh' : 'bh');
    let kind;
    if (isServe) kind = 'serve';
    else if (pos.z >= ch.overheadZ) kind = 'overhead';
    else if (b.bounces === 0) kind = pos.z >= POWER_Z ? 'powerVolley' : 'volley';
    // (input.roll: a high ball rolled back as a normal drive, not driven down flat)
    else if (pos.z >= POWER_Z && !input.roll) kind = 'power';
    else kind = 'ground';
    if (kind === 'power' && jumpable(g, p, wing, pos, input)) kind = 'jump';

    // a smash swiped down aims the way it was swiped, not mirrored like a
    // slice. So does a serve: it's an overhead swing too, so a serve swiped
    // down-right goes right (still as a slice serve). Only its aim: a serve
    // aims at the box, not at a spot on the court.
    if (kind === 'overhead' && input.smash) input = { ...input, ...input.smash };
    if (kind === 'serve' && input.smash && Number.isFinite(input.smash.aim)) input = { ...input, aim: input.smash.aim };
    const isLob = !!input.lob && kind !== 'serve' && kind !== 'overhead';
    // (the lob's extra forgiveness is for lobbing over someone at the net,
    // and for learning it in the tutorial, not for looping every ball high
    // over a baseliner)
    const opp = g.players[1 - p.side];
    const easeLob = isLob && (!!g.drill || -opp.fwd * opp.y < NET_ZONE);
    // (low, 0..1: a shoelace volley, which leaves less time to get it right)
    const low = kind === 'volley' ? comingIn(p) * clamp((0.8 - pos.z) / 0.4, 0, 1) : 0;
    const W = windowFor(p, wing) * (easeLob ? LOB_EASE : 1) * lerp(1, LOW_WINDOW, low) * (kind === 'jump' ? JUMP_WINDOW : 1) *
      (isServe ? 1 : speedWindow(ballSpeed(b)));
    // Where you are matters as well as when you swing: a ball jammed into
    // your body, one at full stretch, or one hit on the run is harder to
    // strike cleanly, so it counts as extra mistiming.
    let balance = 0, note = '';
    if (!isServe) {
      const d = Math.abs(localX), far = ch.reach * STRETCH_FROM;
      if (kind !== 'overhead' && d < 0.3) { balance += ((0.3 - d) / 0.3) * 0.6; note = 'Jammed'; }
      if (d > far) { balance += STRETCH_K * Math.pow(Math.min(1, (d - far) / (ch.reach - far)), 2); note = 'Stretched'; }
      // (an online guest's swipe brings the run it saw on its own phone)
      const run = Number.isFinite(input.run) ? input.run : p.moving ? p.v / ch.speed : 0;
      if (run > 0.3) { balance += ((run - 0.3) / 0.7) * 0.7; if (!note) note = 'On the run'; }
      if (low > 0.3 && note !== 'Stretched') note = 'At your feet';
    }
    // (input.seen: the CPU choosing its shot allows for only part of how
    // awkward the ball is to hit; see STRETCH_SEEN)
    if (Number.isFinite(input.seen)) balance *= input.seen;
    // thrown at it in a lunge: off balance, and no way to allow for it
    const lungeBal = lunged && !Number.isFinite(input.seen) ? LUNGE_K * p.lungeQ : 0;
    if (lunged) note = 'Stretched';
    const e0 = err / W;
    const e = clamp(e0 + (e0 < 0 ? -1 : 1) * (balance + lungeBal), -OUTER, OUTER);
    // Late forehands drift to the hitter's right, late backhands to the left.
    const drift = e * 0.085 * (wing === 'fh' ? 1 : -1);
    const powerF = Math.max(0.7, 1 - 0.1 * Math.pow(Math.abs(e), 1.5));
    const pace = clamp(input.pace, 0, 1), over = clamp(input.over || 0, 0, 1);
    const capF = kind === 'jump' ? 1 : 0.84 + 0.16 * f;   // tired arms: up to a sixth less pace (not jumping into it; a third until 1.18.2)
    let speed, spin, margin, minClear = input.clear || 0.12, depthLine = COURT.HL;
    let side = clamp(input.curve || 0, -1, 1), dropped = false;

    if (kind === 'serve') {
      speed = lerp(30, ch.serve, pace) * capF;
      spin = input.spinDir > 0 ? lerp(0.9, 0.15, pace) : -lerp(0.5, 0.1, pace);
      margin = 0.45 + (1 - pace) * 1.3 - over * 1.6;
      depthLine = COURT.SL;
      minClear = 0.06;
    } else if (kind === 'overhead') {
      speed = ch.pace.fh * 1.25 * (0.85 + 0.15 * pace);
      spin = 0.12;
      margin = 2.2 - over * 2;
      side *= 0.3;
    } else {
      speed = lerp(ch.paceMin, ch.pace[wing], pace) * capF;
      const sm = ch.spin[wing];
      // (hit hard, a drive flattens out; Philosopher's forehand keeps more: spinHold)
      spin = lerp(sm, sm * (ch.spinHold ? ch.spinHold[wing] : 0.12), pace);
      // A slice keeps real backspin even when swiped fast (a flat topspin
      // drive loses its spin with pace, but a hard slice still skids and stays
      // low), and comes off a little slower.
      if (input.spinDir < 0) { spin = -lerp(0.55, 0.3, pace); speed *= 0.9; }
      margin = input.spinDir < 0 ? 1.8 + 2.4 * (1 - pace) : 0.7 + 2.8 * (1 - pace);
      margin -= over * 2.5;
      if (kind === 'power') {
        // A high ball can be driven down hard and flat.
        speed *= 1.22; spin *= spin > 0 ? 0.5 : 0.8; margin *= 0.7;
      }
      // jumping into it: harder still, and down into the court
      if (kind === 'jump') { speed *= JUMP_SPEED; spin *= 0.4; margin *= JUMP_MARGIN; }
      if (kind === 'volley') {
        speed *= 0.72; spin *= 0.3;
        // dug up from the feet, it can only be lifted back
        if (!input.lob) speed *= lerp(1, LOW_VOLLEY, comingIn(p) * clamp((1 - pos.z) / 0.7, 0, 1));
      }
      // a volley above power height can be punched down hard
      if (kind === 'powerVolley') { speed *= 1.1; spin *= 0.3; margin *= 0.7; }
      // a topspin lob: up over a player at the net and down deep
      if (input.lob) { speed = lerp(18, 20, pace) * capF; spin = 1.3; margin = 1.5; side = 0; }
    }

    // launch at angle `ang` to land `along` metres down the court
    const solve = (ang, spd, along, clear) => CT.solveLaunch(pos, { x: fwd * Math.sin(ang), y: fwd * Math.cos(ang) },
      spd, spin, side, Math.max(1.5, along) / Math.cos(ang), clear);
    // A lob goes up first: fix how hard it's launched upward and find the
    // forward speed that lands it `along` metres down the court.
    const lobUp = lerp(13, 15, clamp(input.pace, 0, 1));
    const solveLob = (ang, along, up) => {
      const dir = { x: fwd * Math.sin(ang), y: fwd * Math.cos(ang) }, dist = Math.max(1.5, along) / Math.cos(ang);
      const s = CT.findRoot((v) => {
        const r = CT.flight(pos, { x: dir.x * v, y: dir.y * v, z: up }, spin, side);
        return { f: (r.land.x - pos.x) * dir.x + (r.land.y - pos.y) * dir.y - dist, r };
      }, 2, 25, 0.01, true);
      return { vel: { x: dir.x * s.x, y: dir.y * s.x, z: up }, landing: s.r };
    };
    let target = depthLine - margin;
    let sol;
    if (kind === 'serve') {
      const box = g.serveBox;
      const T = { x: box.sign * COURT.SW * 0.5, y: fwd * (COURT.SL - 1.6) };
      const a0 = Math.atan2(fwd * (T.x - pos.x), fwd * (T.y - pos.y));
      const a = a0 + clamp(input.aim, -0.8, 0.8) * 0.45 + drift;
      sol = solve(a, speed * powerF, target - fwd * pos.y - (1 - powerF) * 9, minClear - (1 - powerF) * 0.7);
    } else {
      // Short swipes aim short (down to ~3 m past the net) and come off softer
      // so they can actually land there.
      const depth = input.depth === undefined ? 1 : clamp(input.depth, 0, 1);
      const toNet = -fwd * pos.y;
      if (ch.dropVolley && /volley/i.test(kind) && input.spinDir < 0 && depth < DROP_DEPTH && toNet > 0.3 && toNet < DROP_REACH) {
        // soft hands: just the pace that takes it over the tape and straight
        // down (the arc through the top of the net and the landing spot)
        dropped = true; target = DROP_PAST; spin = DROP_SPIN; side = 0; minClear = DROP_CLEAR;
        const X = toNet + target, up = COURT.NET_C + DROP_CLEAR - pos.z;
        const bend = Math.max(0.02, (pos.z + up * X / toNet) / (X * target)), rise = up / toNet + bend * toNet;
        speed = Math.sqrt(CT.PHYS.G / (2 * bend) * (1 + rise * rise));
      } else {
        target = lerp(3.2, target, depth);
        speed *= lerp(0.5, 1, depth);
        // however softly it's meant, a clean hit has the legs to get over
        // the net (lifted at most at slope CARRY), and mistiming costs the rest
        const room = CARRY * toNet - (COURT.NET_C + minClear - pos.z);
        if (!isLob && toNet > 2.5 && room > 0.5) speed = Math.max(speed, CARRY_SPARE * toNet * Math.sqrt(CT.PHYS.G / (2 * room)));
      }
      // The swipe angle picks a spot between the sidelines (straight = the
      // middle), so a well-timed angled shot stays in wherever it's hit from.
      const edge = COURT.SW - 0.45;
      const landX = Number.isFinite(input.landX) ? clamp(input.landX, -edge, edge)
        : fwd * edge * clamp(input.aim / AIM_FULL, -1, 1);
      const along = target - fwd * pos.y;
      // Solve the well-timed shot first: re-aim for sidespin curl, and when
      // clearing the net would carry it past the baseline, take pace off.
      // (The CPU tries the same shot at several timings in one frame: the
      // well-timed solve doesn't depend on the timing, so it's kept in
      // input.memo and worked out once.)
      let aimX = landX, spd = speed, a = 0;
      const memo = input.memo;
      if (memo && memo.sol) { sol = memo.sol; spd = memo.spd; a = memo.a; }
      else {
        for (let i = 0; i < 12; i++) {
          a = Math.atan2(fwd * (aimX - pos.x), along);
          sol = isLob ? solveLob(a, along, lobUp) : solve(a, spd, along, minClear);
          const land = sol.landing.land;
          let again = false;
          if (Math.abs(land.x - landX) > 0.25) { aimX -= land.x - landX; again = true; }
          if (target <= depthLine - 0.3 && fwd * land.y > depthLine - 0.25) { spd *= 0.85; again = true; }
          if (!again) break;
        }
        if (memo) { memo.sol = sol; memo.spd = spd; memo.a = a; }
      }
      // Then mistiming spoils it, always the same way (Rahul, 2026-12-22: no
      // randomness). An early swing has risen past the ball and lifts it, so
      // it flies long; a late one is still under way and sends it down, into
      // the net. How far off depends on how fast racket and ball pass each
      // other up and down: a falling ball makes it worse, a rising one
      // milder. A flatter swing (Octopus's) has less up in it to get wrong
      // (missTilt), except when he only scoops it back at full stretch
      // (float). It also drifts sideways and loses a little pace. Contact
      // height, pace and spin need nothing here: a low or a fast flat ball
      // has little room between the net and the baseline, and topspin more.
      if (!isLob && kind !== 'overhead') {
        const v = sol.vel, flat = Math.hypot(v.x, v.y), spd1 = Math.hypot(flat, v.z) * (1 - (1 - powerF) * MISS_PACE);
        const pass = clamp(1 - b.vel.z / SWING_RISE, 0.3, 2), share = dropped ? DROP_TILT : /volley/i.test(kind) ? lerp(VOLLEY_TILT, LOW_TILT, low) : input.float ? 1 : kind === 'jump' ? JUMP_TILT * p.ch.missTilt : p.ch.missTilt;
        const up = Math.atan2(v.z, flat) - e * Math.abs(e) * MISS_TILT * pass * share, turn = Math.atan2(v.x, v.y) + drift * MISS_DRIFT;
        const vel = { x: Math.sin(turn) * Math.cos(up) * spd1, y: Math.cos(turn) * Math.cos(up) * spd1, z: Math.sin(up) * spd1 };
        return { pos, vel, spin, side, kind, wing, err, e, powerF, lob: false, note, over };
      }
      // (a lob or a smash: slower, shorter and off line)
      if (Math.abs(drift) > 0.002 || powerF < 0.999) {
        sol = isLob ? solveLob(a + drift, along - (1 - powerF) * 9, lobUp * powerF)
          : solve(a + drift, spd * powerF, along - (1 - powerF) * 9, minClear - (1 - powerF) * 0.7);
        if (isLob) { const vel = sol.vel; return { pos, vel, spin, side, kind, wing, err, e, powerF, lob: true, note }; }
        // (a soft ball, like a scoop off a drop shot, dips by less)
        sol.vel.z -= (1 - powerF) * 2 * Math.min(1, spd / 25);
      }
    }
    const vel = sol.vel;
    return { pos, vel, spin, side, kind, wing, err, e, powerF, lob: isLob, note, over };
  }

  // Could p play a jumping shot at the ball at `pos` on `wing` with this
  // swipe (see JUMP_Z)? input: pace, spinDir, lob, run as in computeShot.
  function jumpable(g, p, wing, pos, input) {
    const ch = p.ch, b = g.ball;
    if (ch.jump !== wing || b.bounces === 0 || input.lob || input.spinDir < 0 || clamp(input.pace, 0, 1) < JUMP_PACE) return false;
    if (pos.z < JUMP_Z || pos.z >= ch.overheadZ || Math.hypot(b.vel.x, b.vel.y, b.vel.z) > JUMP_SLOW) return false;
    const d = Math.abs(pos.x - p.x), run = Number.isFinite(input.run) ? input.run : p.moving ? p.v / ch.speed : 0;
    return d >= 0.3 && d <= ch.reach * 0.6 && run <= JUMP_RUN;
  }
  // Still in the air or landing from a jumping shot.
  const jumping = (g, p) => p.jumpAt >= 0 && g.time < p.jumpAt + JUMP_AIR + JUMP_RECOVER;
  // What a jumping shot would cost p in stamina now (the swing, the power
  // streak and the jump).
  const jumpCost = (p) => STAMINA_SWING + 3 * (p.streak + 1) + JUMP_COST;

  function applyShot(g, p, shot) {
    const b = g.ball;
    // met in the last FRAME of reach: off the frame (see STRETCH_K)
    const reachD = Math.abs(b.pos.x - p.x), edge = p.ch.reach - FRAME;
    if (shot.kind !== 'serve' && shot.kind !== 'overhead' && !g.drill && reachD > edge) {
      const out = Math.sign(b.pos.x - p.x) || 1, k = clamp((reachD - edge) / FRAME, 0, 1);
      shot = { ...shot, vel: { x: out * lerp(FRAME_SPRAY[0], FRAME_SPRAY[1], k), y: p.fwd * Math.max(2, Math.abs(b.vel.y) * 0.2), z: 3 + 2 * (1 - k) },
        spin: 0, side: 0, note: 'Stretched' };
    }
    b.pos = { ...shot.pos };
    b.vel = shot.vel; b.spin = shot.spin; b.side = shot.side;
    b.active = true; b.inFlight = true; b.bounces = 0; b.netted = false;
    b.lastHitter = p.side;
    b.isServe = shot.kind === 'serve';
    g.held = null;
    // once in at the net and volleying, automove covers the passing angle
    // rather than going back to the spot they tapped on the way in
    if (-p.fwd * p.y < NET_ZONE) p.netSpot = null;
    // (more than they have left: out of breath, see GASSED)
    const gassed = shot.kind === 'jump' && p.stamina < jumpCost(p);
    p.stamina = Math.max(0, p.stamina - STAMINA_SWING);
    if (shot.kind !== 'serve') {
      g.scout[p.side][shot.wing].n++;
      if (-p.fwd * p.y < NET_ZONE) p.seenAtNet = true;
      // (for the net player's scouting) how often they lob someone at the net
      const sc = g.scout[p.side], opp = g.players[1 - p.side];
      if (opp.atNet && -opp.fwd * opp.y < NET_COMMIT) { sc.vsNet = (sc.vsNet || 0) + 1; if (shot.lob) sc.lobs = (sc.lobs || 0) + 1; }
    }
    // Back-to-back power groundstrokes cost 3, 6, 9... so baseline power
    // can't be spammed. Shots out of the air don't count and break the run:
    // an approach, a power volley and a smash is one attack, not three.
    if (shot.kind === 'power' || shot.kind === 'jump') { p.streak++; p.stamina = Math.max(0, p.stamina - 3 * p.streak - (shot.kind === 'jump' ? JUMP_COST : 0)); }
    else if (shot.kind !== 'serve') p.streak = 0;
    p.swing = 0;
    // (the renderer draws the jump from this: jumpPhase)
    p.jumpAt = shot.kind === 'jump' ? g.time : -1;
    p.gassedUntil = gassed ? g.time + JUMP_AIR + JUMP_RECOVER + GASSED : 0;
    p.swingWing = shot.kind === 'overhead' ? 'oh' : shot.kind === 'serve' ? 'serve' : shot.wing;
    g.phase = 'rally';
    g.lastHitT = g.time;
    for (const q of g.players) { q.prevRel = null; q.cross = null; q.pending = null; }
    const kmh = Math.round(Math.hypot(b.vel.x, b.vel.y, b.vel.z) * 3.6);
    // (for the returner's scouting) how hard their first and second serves come, recent ones counting most
    if (shot.kind === 'serve' && !g.drill) {
      const sc = g.scout[p.side], k = g.match.firstServe ? 'f' : 's';
      const sp = sc.pace || (sc.pace = { f: 0, fn: 0, s: 0, sn: 0 });
      sp[k] = sp[k + 'n'] ? sp[k] + (kmh - sp[k]) * 0.35 : kmh;
      sp[k + 'n']++;
    }
    const info = {
      side: p.side, kind: shot.kind, wing: shot.wing, kmh,
      // where the racket met it (for 3D sound)
      x: +b.pos.x.toFixed(2), y: +b.pos.y.toFixed(2), z: +b.pos.z.toFixed(2),
      spin: shot.lob ? 'Lob' : shot.spin > 0.35 ? 'Topspin' : shot.spin < 0 ? 'Slice' : 'Flat',
      curve: Math.abs(shot.side) > 0.2 ? (shot.side * p.fwd > 0 ? 'curls right' : 'curls left') : '',
      errMs: Math.round(shot.err * 1000),
      perfect: Math.abs(shot.e) < 0.35,
      note: Math.abs(shot.e) >= 0.35 ? shot.note : '',
      // swiped so fast it lost its margin (a full-pace drive or serve this
      // overhit lands long), so the player can tell why a good one went out
      overhit: shot.over >= OVERHIT && shot.kind !== 'overhead' && !shot.lob,
      // (for the achievements) met beyond 60% of the player's reach, met out
      // wide (past the singles sideline), and the opponent inside their
      // service line, i.e. at the net
      stretched: shot.note === 'Stretched',
      wide: Math.abs(shot.pos.x) > COURT.SW,
      gassed,
      vsNet: Math.abs(g.players[1 - p.side].y) < COURT.SL,
    };
    g.lastShot = info;
    g.shots++;
    // where will it land? used for the landing marker
    const fl = CT.flight(b.pos, b.vel, b.spin, b.side);
    g.predLand = fl.land;
    const other = g.players[1 - p.side];
    other.from = -other.fwd * other.y;   // (for a ball at their feet: comingIn)
    g.aimFrom = shot.kind === 'serve' ? null : { wing: shot.wing, x: other.x };
    // auto-moving players need a moment to read the shot; a human moving
    // themselves already has their own reaction time
    // (returners split-step as the server swings, so they react faster)
    // (Philosopher reads the ball a little quicker than Octopus: ch.react)
    if (autoMoves(g, other.side)) {
      // up at the net a CPU reads a shot no faster than a person's player does
      const read = g.control[other.side] !== 'cpu' ? REACT : -other.fwd * other.y < NET_ZONE ? Math.max(REACT, g.cpuReact) : g.cpuReact;
      other.reactUntil = g.time + (b.isServe ? 0.08 : read + (other.ch.react || 0));
      cpuPlan(g, other);
      // guessed right and already running: no time lost reading the shot.
      // Guessed wrong: caught on the wrong foot, with the weight to turn round
      const way = other.guess ? other.guess * (other.tx - other.x) : 0;
      if (way > 0.3) other.reactUntil = g.time;
      else if (way < -0.3) other.reactUntil += WRONG_FOOT;
      other.guess = 0;
    }
    if (autoMoves(g, p.side)) cpuRecover(g, p);
    // (for the hero shot) a ball that lands in and that the other player
    // can't get to in time, however fast they run
    info.unreachable = !g.drill && beyondReach(g, other);
    emit(g, 'hit', info);
  }

  // A swing that misses still plays the stroke, on the side the ball is on
  // (at = where it would have been met; defaults to where the ball is now).
  function swingMiss(g, p, reason, at) {
    const x = at ? at.x : g.ball.pos.x, z = at ? at.z : g.ball.pos.z;
    const px = at && at.px !== undefined ? at.px : p.x;   // (a late swing: where they were as it passed)
    if (p.swing < 0) {
      p.swing = 0;
      p.swingWing = z >= p.ch.overheadZ ? 'oh' : (x - px) * p.fwd >= -0.05 ? 'fh' : 'bh';
    }
    emit(g, 'whiff', { side: p.side, reason });
  }

  // `at`: where the ball crossed p's contact plane, when the swing comes
  // after that. A ball they could reach there that has gone by now was
  // missed by being late, not by being out of reach.
  function tryHit(g, p, input, err, at) {
    if (!canReach(g, p)) {
      swingMiss(g, p, at && reachedAt(p, at) ? 'Too late' : 'Out of reach', at); return false;
    }
    const shot = computeShot(g, p, input, err);
    applyShot(g, p, shot);
    return true;
  }

  // A swipe from a controller. `input` as in computeShot.
  // Timing is judged in game seconds, so on the slower levels a swipe that
  // looks on time is exactly as on time as on Pro (the windows just last longer).
  // `errOverride` (game seconds, + = late) is timing already judged on the guest's
  // phone against the ball it saw, so network delay doesn't make it late.
  function requestSwipe(g, side, input, errOverride) {
    if (g.remote) return;
    const p = g.players[side];
    const b = g.ball;
    const given = typeof errOverride === 'number';
    if (g.phase === 'toss' && g.server === side) {
      let peak = g.peakT;
      if (peak === null) peak = g.time + Math.max(0, b.vel.z) / PHYS.G;
      const err = given ? errOverride : g.time - peak;
      if (Math.abs(err) > OUTER * windowFor(p, 'fh')) {
        emit(g, 'whiff', { side, reason: err < 0 ? 'Too early, wait for the top of the toss' : 'Too late' });
        return;
      }
      // the guest hit the toss where they saw it, which is higher than it is here by now
      let contactT = null;
      if (given && g.peakBall) {
        const tb = rewound(g.peakBall, err);
        if (tb) { g.ball = tb; contactT = g.peakT + Math.max(0, err); }
      }
      applyShot(g, p, computeShot(g, p, input, err));
      if (contactT !== null) catchUp(g, g.time - contactT - SHOT_SHARE);
      return;
    }
    if (!swingable(g, p)) return;
    const lead = swingLead(input) * g.timeScale;
    // (the ball as it reaches them, or as it will: how fast it is there sets the window)
    const crossed = p.cross && p.cross.t >= g.lastHitT;
    const ahead = crossed ? null : predictCross(g, p, 3);
    const Wout = outerWindow(p, input, crossed ? ballSpeed(p.cross.ball) : ahead && ahead.v);
    if (given) {
      errOverride -= lead;
      if (errOverride > Wout) { swingMiss(g, p, 'Too late', p.cross); return; }
      if (errOverride < -Wout) { swingMiss(g, p, 'Too early', ahead); return; }
      // the ball may already have reached them here while the swipe was in flight
      if (p.cross && p.cross.t >= g.lastHitT) hitAsSeen(g, p, input, errOverride);
      else p.pending = { t: g.time, input, err: errOverride };
      return;
    }
    if (crossed) {
      const err = g.time - p.cross.t - lead;
      if (err <= Wout) { tryHit(g, p, input, err, p.cross); return; }
      swingMiss(g, p, 'Too late', p.cross);
      return;
    }
    const c = ahead;
    if (!c) { emit(g, 'whiff', { side, reason: 'Nothing to hit' }); return; }
    if (c.t + lead > Wout) { swingMiss(g, p, 'Too early', c); return; }
    // (timed from `lead` before now, so the lateness worked out at contact counts from then)
    p.pending = { t: g.time - lead, input };
  }

  // The ball `dt` seconds of game time after state `b`, or null if it bounces
  // twice (or hits the net) on the way.
  function rewound(b, dt) {
    const c = CT.cloneBall(b);
    for (let t = 0; t < dt; t += PHYS.DT) {
      const ev = CT.stepBall(c, PHYS.DT);
      if (ev === 'net') return null;
      if (ev === 'bounce' && c.inFlight && ++c.bounces >= 2) return null;
    }
    return c;
  }

  // An online guest's swipe for a ball that has already reached them on this
  // phone. They saw the ball a trip late and the swipe took another trip to
  // arrive, so hit it from where they met it: the contact plane plus their
  // lateness, with the player where they were then. Then fly the shot on to
  // where it is by now, which is where the guest's phone (which played the
  // shot the moment they swiped) already shows it.
  function hitAsSeen(g, p, input, err) {
    const at = p.cross;
    const contactT = at.t + Math.max(0, err);
    const b = rewound(at.ball, Math.max(0, err));
    if (!b) { swingMiss(g, p, 'Too late', at); return; }
    const x = p.x, y = p.y, now = g.ball;
    g.ball = b; p.x = at.px; p.y = at.py;
    const hit = tryHit(g, p, input, err, at);
    // keep running from where they really are
    p.x = x; p.y = y;
    if (!hit) { g.ball = now; return; }
    catchUp(g, g.time - contactT - SHOT_SHARE);
  }

  // Fly the guest's shot on to where it is by now, SHOT_SHARE behind
  // schedule; if it arrived quicker than that, hold it on the racket for the
  // rest.
  function catchUp(g, dt) {
    g.ballWait = Math.max(0, -dt);
    g.warp = dt > 0 ? { t: g.lastHitT, ball: CT.cloneBall(g.ball), acc: 0, behind: dt } : null;
    flyOn(g, dt);
  }

  // Fly the ball `dt` seconds of game time on the spot (a rewound shot
  // catching up to the present), with the usual net and bounce calls.
  function flyOn(g, dt) {
    dt = Math.min(dt, 1);
    for (let t = PHYS.DT; t <= dt + 1e-9 && g.phase === 'rally' && g.ball.active; t += PHYS.DT) {
      const b = g.ball, from = { x: b.pos.x, y: b.pos.y, z: b.pos.z };
      const ev = CT.stepBall(b, PHYS.DT), hit = CT.hitScenery(b, from);
      if (ev === 'net') emit(g, 'net', netAt(g));
      if (ev === 'bounce') onBounce(g);
      if (hit) onScenery(g, hit);
      if (offRoof(b, from)) judge(g, false);
    }
  }

  // On the guest: play its own swipe at once instead of waiting a round trip
  // for the host to send the shot back, so the ball leaves the racket when
  // they swing. The host makes the same call against the same ball (shots
  // are deterministic), and its snapshots take over once they include it.
  // Sets input.run, so call it before sending the swipe.
  function predictSwipe(g, side, input, err) {
    if (!g.remote) return;
    const p = g.players[side];
    input.run = p.moving ? p.v / p.ch.speed : 0;
    if (g.phase === 'toss' && g.server === side) {
      if (Math.abs(err) <= OUTER * windowFor(p, 'fh')) predictHit(g, p, input, err);
      return;
    }
    if (!swingable(g, p)) return;
    const crossed = p.cross && p.cross.t >= g.lastHitT;
    const ahead = crossed ? null : predictCross(g, p, 3);
    const Wout = outerWindow(p, input, crossed ? ballSpeed(p.cross.ball) : ahead && ahead.v);
    err -= swingLead(input) * g.timeScale;
    if (Math.abs(err) > Wout) return;
    if (p.cross && p.cross.t >= g.lastHitT) predictHit(g, p, input, err);
    else p.pending = { t: g.time, input, err };   // hit it as it reaches them (stepRemote)
  }

  function predictHit(g, p, input, err) {
    if (g.phase !== 'toss' && !canReach(g, p)) return;   // the host will say why
    const was = { lastHitT: g.lastHitT, phase: g.phase, wall: g.wall };
    applyShot(g, p, computeShot(g, p, input, err));
    g.predicted = was;
    g.ballWait = SHOT_SHARE;
  }

  // The host turned the guest's swipe down after all: go back to its state.
  function cancelPrediction(g) {
    if (g.predicted) g.predicted.wall = -Infinity;
  }

  // ---------------- CPU ----------------
  // Where to stand at the net after a shot: on the line that splits the
  // opponent's passing angle (from where they'll strike the ball to the two
  // corners behind this player), NET_COVER metres off the net. A ball sent
  // wide pulls the player across to that side, which is what closes the
  // down-the-line pass without opening the cross-court one. A weaker CPU
  // only partly reads it and stays nearer the middle.
  function netCover(g, c) {
    const land = g.predLand, b = g.ball;
    const mine = b.active && b.lastHitter === c.side && b.bounces === 0 && land && c.fwd * land.y > 0;
    // they meet it a stride or two behind the bounce, a little wider
    const px = mine ? clamp(land.x * 1.1, -COURT.SW - 1.5, COURT.SW + 1.5) : g.players[1 - c.side].x;
    const py = mine ? Math.min(c.fwd * land.y + 1.5, COURT.HL + 1.5) : -g.players[1 - c.side].fwd * g.players[1 - c.side].y;
    let ux = 0, uy = 0;
    for (const cx of [-COURT.SW, COURT.SW]) {
      const dx = cx - px, dy = py + COURT.HL, d = Math.hypot(dx, dy);
      ux += dx / d; uy += dy / d;
    }
    const cpu = g.control[c.side] === 'cpu';
    const read = cpu ? 0.5 + 0.5 * g.cpuSmart : 1;
    // Lobbed over a few times, a smart CPU gives itself room to get back
    // for the next one (and gives up some of the angle for it).
    const sc = g.scout[1 - c.side];
    const lobRate = (sc.lobs || 0) / ((sc.vsNet || 0) + 6);
    const d = NET_COVER + (cpu ? LOB_COVER * g.cpuSmart * clamp(lobRate * 3, 0, 1) : 0);
    const x = px + ux * (py + d) / uy;
    return { x: clamp(x * read, -2.5, 2.5), y: -c.fwd * d };
  }

  function cpuRecover(g, c) {
    const opp = g.players[1 - c.side];
    c.plan = null; c.braking = false;
    const cpu = g.control[c.side] === 'cpu';
    if (c.netSpot && !cpu) {
      // a spot the player tapped: keep heading there
      c.atNet = true;
      c.tx = c.netSpot.x; c.ty = c.netSpot.y;
      return;
    }
    // Following a shot in (an approach, a serve it follows in), or already
    // on its way in or in the front of the court: keep coming in to the net
    // and cover the passing angle, rather than turning back halfway.
    // Lobbed back past COMMIT, it settles at the baseline instead.
    const fromNet = -c.fwd * c.y;
    // (a baseliner drawn in by a short ball stays: turning back halfway got him passed)
    const zone = cpu && (!c.ch.tactics.approach || c.ch.tactics.approachMin) ? BASELINER_ZONE : NET_ZONE;
    if (c.netSpot || fromNet < zone || (c.atNet && fromNet < NET_COMMIT)) {
      c.netSpot = null;
      c.atNet = true;
      const s = netCover(g, c);
      c.tx = s.x; c.ty = s.y;
      return;
    }
    c.atNet = false;
    const cover = g.control[c.side] === 'cpu' ? g.cpuCover : 0.15;
    // After its own shot it covers the replies from where that shot is
    // sending the opponent. Automove stands on their bisector (REPLY_D); a
    // CPU takes a step to the far side of the middle from where the ball
    // will land (on the bisector, it loses more points).
    // Otherwise it shades towards where the opponent is standing.
    const b = g.ball, land = g.predLand;
    const mine = b.active && b.lastHitter === c.side && b.bounces === 0 && land && c.fwd * land.y > 0;
    c.ty = -c.fwd * c.ch.home;
    c.tx = !mine ? clamp(opp.x * cover, -2.2, 2.2)
      : cpu ? clamp(-land.x * BISECT, -1, 1)
      : bisector(b, land, opp, c.ch.home);
  }

  // Where on the bisector of the opponent's replies to stand, `depth` (m)
  // from the net, for ball b (just hit) bouncing at land: it's met where its
  // line carries on to the opponent's depth.
  function bisector(b, land, opp, depth) {
    const t = (opp.y - b.pos.y) / (land.y - b.pos.y || 1e-6);
    const hx = clamp(b.pos.x + (land.x - b.pos.x) * t, -COURT.DW - 1, COURT.DW + 1);
    const hy = Math.max(Math.abs(opp.y), 4);
    return clamp(-hx * (depth - REPLY_D) / (hy + REPLY_D), -2, 2);
  }

  // Pulling up: a player who sees the ball won't come back (it's going out,
  // or the point is over) slows to a stop where they are, rather than
  // turning round and running back to their spot (updatePlayers).
  function pullUp(p) {
    p.braking = p.v > 0.05;
    p.plan = null;
    if (!p.braking) { p.tx = p.x; p.ty = p.y; }
  }

  // A ball headed for the tape: the auto-moving players (CPU, and the human
  // on automove) can't tell that from the racket, so they have set off for
  // it as if it clears. Once it's in the net they pull up within a stride.
  function easeOff(g) {
    for (const p of g.players) {
      if (!autoMoves(g, p.side)) continue;
      const d = Math.min(Math.hypot(p.tx - p.x, p.ty - p.y), p.moving ? 0.5 : 0);
      p.tx = p.x + p.dirX * d; p.ty = p.y + p.dirY * d;
      p.plan = null;
    }
  }

  // How long c would have to spare (s; negative: can't get there) for a good
  // drive into the corner on side `s`, if it only set off once it was hit.
  // lead: the time until then, which c spends getting to where it's heading.
  function cornerSpare(g, c, opp, s, lead) {
    const speed = moveSpeed(c), go = c.tx - c.x;
    const x = c.x + Math.sign(go) * Math.min(Math.abs(go), speed * lead);
    const deep = Math.abs(opp.y) + Math.abs(c.y);
    const at = opp.x + (s * (COURT.SW - 0.4) - opp.x) * deep / (Math.abs(opp.y) + COURT.HL * 0.85);
    // (someone hitting on the run doesn't hit as hard)
    const t = Math.hypot(at - opp.x, deep) / (opp.moving && opp.v > 3 ? DRIVE_RUN : DRIVE_SET);
    return t - g.cpuReact - (c.ch.react || 0) - runTime(Math.max(0, Math.abs(at - x) - c.ch.reach), speed);
  }

  // Setting off before the opponent has hit is a gamble, and a CPU that did it
  // all the time could be taught to leave a side open. So a thinking CPU
  // guesses only when it's worth it, and otherwise waits for the shot:
  // - defending: it can't cover both corners any more, but going early gets
  //   it to one of them. It goes where they like to hit from that wing, or,
  //   without a habit to go on, for the corner it would otherwise lose.
  // - attacking: they're pulled wide, so reading the shot early sets up a
  //   winner. Only on a clear habit, and only if it could still turn round
  //   and get to the other corner.
  // A counter-puncher (tactics.read) reads people better: he sets off sooner,
  // and is harder to fool about their habits (habitSide).
  // It never sees the swipe itself.
  function cpuAnticipate(g) {
    const b = g.ball;
    for (const c of g.players) {
      const opp = g.players[1 - c.side];
      if (g.control[c.side] !== 'cpu' || c.guess || c.atNet || g.drill || !incomingTo(g, opp)) continue;
      const gap = opp.fwd * b.pos.y - (opp.fwd * opp.y + CONTACT_AHEAD), v = -opp.fwd * b.vel.y;
      if (gap <= 0 || v <= 0) continue;
      const lead = gap / v;
      if (lead > GUESS_LEAD * g.cpuSmart * (1 + c.ch.tactics.read)) continue;
      const spare = { '-1': cornerSpare(g, c, opp, -1, lead), 1: cornerSpare(g, c, opp, 1, lead) };
      const worst = spare[1] < spare[-1] ? 1 : -1;
      const habit = habitSide(g, c, opp);
      if (spare[worst] < 0) {
        const s = habit || worst;
        const early = lead + g.cpuReact + (c.ch.react || 0);
        // (already covered: stay. Too far gone even with a head start: stay)
        if (spare[s] >= 0 || spare[s] + early < 0) continue;
        c.guess = s; c.guessWhy = 'defend';
      } else if (habit && Math.abs(opp.x) > PULLED_WIDE && spare[-habit] > 2 * lead + WRONG_FOOT + TURN_ROOM) {
        c.guess = habit; c.guessWhy = 'attack';
      } else continue;
      c.tx = clamp(c.tx + c.guess * GUESS_STEP, -COURT.SW, COURT.SW);
    }
  }

  // Which side (-1, 1) opp has been hitting to from the wing this ball is on,
  // or if it's more telling, whether they go for the open court; 0: no habit.
  function habitSide(g, c, opp) {
    const aim = g.scout[opp.side].aim;
    if (!aim) return 0;
    const w = aim[(g.ball.pos.x - opp.x) * opp.fwd >= 0 ? 'fh' : 'bh'], open = aim.open;
    let u = w.n >= GUESS_AFTER ? w.u : 0;
    const read = c.ch.tactics.read;
    if (open.n >= GUESS_AFTER && Math.abs(open.u) > Math.abs(u)) {
      if (Math.abs(c.x) > OPEN_FROM) u = -Math.sign(c.x) * open.u;
      // (a good reader knows that this one plays the gap, and there's none now)
      else if (read) u = 0;
    }
    return Math.abs(u) > HABIT + STRICT * read ? Math.sign(u) : 0;
  }

  function cpuPlan(g, c) {
    c.braking = false;
    const b = CT.cloneBall(g.ball);
    const ch = c.ch, fwd = c.fwd, R = fwd;   // R: +x is the CPU's right when fwd = 1
    const speed = moveSpeed(c);
    let t = 0, bounces = b.bounces;
    const cands = [];
    let step = 0, letGo = false;
    // (the CPU makes up its mind to jump at this one before it moves, and
    // only then sets up for it: see JUMP_Q)
    // (not up at the net: there it's volleyed or smashed before it bounces)
    const jumpy = !c.atNet && (g.control[c.side] !== 'cpu' || Math.random() < ch.tactics.jumpGo * g.cpuSmart);
    // A CPU that steps in for its drop shots (tactics.stepIn: Philosopher),
    // with them camped deep, makes up its mind to play one, then looks for a
    // ball it can take inside the court (closer than dropFrom) with time to
    // set up, and goes forward to meet it there (cpuChooseShot drops it).
    const opp = g.players[1 - c.side], T = ch.tactics;
    const dropLook = g.control[c.side] === 'cpu' && T.stepIn && !c.atNet && !g.ball.isServe && -opp.fwd * opp.y > 12.5 &&
      Math.random() < T.drop * (0.4 + g.cpuSmart);
    const dropRoom = -opp.fwd * opp.y + 0.8 * Math.abs(opp.x);
    while (t < 4.5) {
      // (read as if it clears the net: nobody knows a ball is netted until it is)
      const ev = CT.stepBall(b, PHYS.DT, NO_NET);
      t += PHYS.DT; step++;
      if (ev === 'bounce') {
        if (bounces === 0) {
          const onMySide = fwd * b.pos.y < 0;
          const good = g.ball.isServe ? CT.inServiceBox(b.pos.x, b.pos.y, g.serveBox) : CT.inSingles(b.pos.x, b.pos.y);
          if (!onMySide || (!good && outBy(b.pos.x, b.pos.y, g.ball.isServe && g.serveBox) > CHASE_OUT)) {
            pullUp(c); c.leaving = true; return;
          }
          // just out: it looks playable for a while, so run at it, then let it go
          if (!good) letGo = true;
        }
        bounces++;
        if (bounces >= 2) break;
      }
      if (step % 3) continue;
      if (fwd * b.pos.y >= 0 || fwd * b.vel.y >= 0) continue;
      const bounced = bounces > 0;
      if (letGo && !bounced) continue;   // don't stand in its way and volley it
      const z = b.pos.z;
      if (bounced) { if (z < 0.25 || z > ch.maxZ) continue; }
      else {
        if (g.ball.isServe) continue;
        if (z < (c.atNet ? 0.3 : 0.45) || z > ch.maxZ) continue;
        if (fwd * b.pos.y < -8 && z < ch.overheadZ) continue;   // only volley near the net
        // a ball dropping below the tape right by the net can't be volleyed back over
        if (z < CT.netHeight(b.pos.x) + 0.1 && fwd * b.pos.y > -2) continue;
      }
      for (const wing of ['fh', 'bh']) {
        const ws = wing === 'fh' ? 1 : -1;
        let px = b.pos.x - ws * R * 0.75;
        let py = b.pos.y - fwd * CONTACT_AHEAD;
        if (fwd * py > -0.8 || fwd * py < -16.5) continue;
        const dist = Math.hypot(px - c.x, py - c.y);
        const slack = t - ((c.reactUntil - g.time) + runTime(dist, speed * backF((py - c.y) / Math.max(dist, 1e-6), fwd)) + 0.12);
        let q = -Math.abs(z - 1.0) + (bounced ? 0.4 : 0);
        // at the net: volley it rather than backing up for the bounce
        if (c.atNet) q += bounced ? -1.5 : 0.8;
        if (!bounced && z >= POWER_Z + 0.1 && z < ch.overheadZ) q += 0.6;   // power volley height
        // Punish high balls: smash them out of the air, or take them at
        // shoulder height after the bounce for a power shot.
        if (z >= ch.overheadZ && !bounced) q += 2.2;
        // (not a moonball out deep: that's taken lower, on the rise)
        else if (bounced && z >= POWER_Z + 0.1 && -fwd * py < 10) q += 1.0 + 0.5 * (z - POWER_Z);
        // A high, slowish ball on their jumping wing, with time to get set:
        // be there to jump into it (see JUMP_Z), however deep it is.
        const jump = jumpy && bounced && wing === ch.jump && z >= JUMP_Z + 0.08 && z < ch.overheadZ - 0.05 && slack >= JUMP_PLAN &&
          Math.hypot(b.vel.x, b.vel.y, b.vel.z) <= JUMP_SLOW;
        if (jump) q += JUMP_Q;
        const from = -fwd * py;
        const drop = dropLook && bounced && !jump && z > 0.6 && from < T.dropFrom && dropRoom > from + DROP_EDGE * g.cpuSmart && slack >= 0.3;
        if (drop) q += STEP_IN_Q;
        q -= Math.max(0, -fwd * py - ch.home) * 0.25;   // don't drift too far back
        // (as the CPU he may take it earlier, to rush you: `early`)
        q += (ch.tactics.late - (g.control[c.side] === 'cpu' ? ch.tactics.early : 0)) * t + (wing === 'fh' ? ch.tactics.fhPref : 0);
        // in a tutorial drill, automove sets the player up on the lesson's
        // wing (Octopus would otherwise take a forehand feed on his backhand)
        if (g.drill && c.side === 0 && g.drill.cur && wing === g.drill.cur) q += 3;
        q -= dist * 0.05;
        cands.push({ t, x: px, y: py, z, slack, q, wing, jump, drop, ball: jump && g.control[c.side] === 'cpu' ? Object.assign(CT.cloneBall(b), { bounces }) : null });
      }
    }
    c.leaving = letGo;
    if (!cands.length) { cpuRecover(g, c); c.leaving = letGo; return; }
    let best = null;
    for (const k of cands) if (k.slack >= 0.15 && (!best || k.q > best.q)) best = k;
    if (!best) for (const k of cands) if (!best || k.slack > best.slack) best = k;
    // A CPU only sets up for a jump it can land: once it's off the ground
    // it goes through with it (cpuChooseShot)
    if (best.ball && !jumpLands(g, c, best)) {
      best = null;
      for (const k of cands) { if (k.jump) { k.jump = false; k.q -= JUMP_Q; } if (k.slack >= 0.15 && (!best || k.q > best.q)) best = k; }
      if (!best) for (const k of cands) if (!best || k.slack > best.slack) best = k;
    }
    c.plan = best;
    c.tx = best.x; c.ty = best.y;
  }

  // Would CPU c's jumping shot from candidate k (cpuPlan) go wide into the
  // open court and land in, even mistimed by its share of the CPU's error
  // (JUMP_GUARD)? Tried at full pace and a little less, as cpuChooseShot does.
  function jumpLands(g, c, k) {
    const keep = { ball: g.ball, x: c.x, y: c.y, plan: c.plan, moving: c.moving, v: c.v };
    const opp = g.players[1 - c.side], tx = (opp.x > 0 ? -1 : 1) * (COURT.SW - 0.45) * 0.8;
    g.ball = k.ball; c.x = k.x; c.y = k.y; c.plan = k; c.moving = false; c.v = 0;
    try {
      for (let pace = 1; pace >= JUMP_PACE - 1e-9; pace -= 0.07) {
        const input = { aim: 0, landX: tx, pace, over: 0, spinDir: 1, curve: 0, depth: 1, clear: 0.35, jump: true, memo: {} };
        const e = (JUMP_GUARD[0] + JUMP_GUARD[1] * g.cpuSmart) * cpuTimingError(g, c, k.wing, pace, true);
        const ok = (err) => { const shot = computeShot(g, c, input, err); return shot.kind === 'jump' && landsIn(c, shot); };
        if (ok(0) && ok(e) && ok(-e)) return true;
      }
      return false;
    } finally { Object.assign(c, { x: keep.x, y: keep.y, plan: keep.plan, moving: keep.moving, v: keep.v }); g.ball = keep.ball; }
  }
  // Whether `shot` by c lands in with room to spare (the CPU's own test).
  function landsIn(c, shot) {
    const fl = CT.flight(shot.pos, shot.vel, shot.spin, shot.side), land = fl.land;
    return c.fwd * land.y > 0.3 && fl.netClear > 0.3 && Math.abs(land.x) < COURT.SW - 0.25 && Math.abs(land.y) < COURT.HL - 0.3;
  }

  // True when the ball in flight lands in and bounces twice before `o` can
  // get a racket to it from where they are, even running flat out from the
  // moment they react (the same reach and running as a real attempt, with a
  // little to spare, so a ball that might just be reached never counts).
  function beyondReach(g, o) {
    const b = CT.cloneBall(g.ball), fwd = o.fwd, speed = moveSpeed(o);
    const react = autoMoves(g, o.side) ? Math.max(0, o.reactUntil - g.time) : REACT;
    let t = 0, bounces = b.bounces, step = 0;
    while (t < 4.5) {
      const ev = CT.stepBall(b, PHYS.DT);
      t += PHYS.DT; step++;
      if (ev === 'net') return false;
      if (ev === 'bounce') {
        if (bounces === 0) {
          const good = g.ball.isServe ? CT.inServiceBox(b.pos.x, b.pos.y, g.serveBox) : CT.inSingles(b.pos.x, b.pos.y);
          if (!good || fwd * b.pos.y >= 0) return false;
        }
        if (++bounces >= 2) return true;
      }
      if (step % 2 || fwd * b.pos.y >= 0) continue;
      const z = b.pos.z;
      if (z > o.ch.maxZ || (bounces === 0 && (g.ball.isServe || z < 0.3)) || (bounces > 0 && z < 0.1)) continue;
      // (nor one they could still lunge at; nobody lunges at a serve)
      const lat = Math.max(0, Math.abs(b.pos.x - o.x) - o.ch.reach - (g.ball.isServe ? 0 : LUNGE_MAX));
      const dep = Math.max(0, Math.abs(b.pos.y - o.y) - 2.8);
      const dist = Math.hypot(lat, dep);
      const sp = speed * backF((b.pos.y - o.y) / Math.max(Math.hypot(b.pos.x - o.x, b.pos.y - o.y), 1e-6), fwd);
      // (someone already running needn't speed up first: count them at top speed)
      const need = react + (o.v > 0.5 ? dist / sp : runTime(dist, sp));
      if (t + 0.06 >= need) return false;
    }
    return bounces >= 1;
  }

  // How far (m) a bounce at x, y lands outside the singles court, or outside
  // the service box `box` when given.
  function outBy(x, y, box) {
    if (box) {
      const sx = box.sign * x;
      return Math.hypot(Math.max(0, -sx, sx - COURT.SW), Math.max(0, Math.abs(y) - COURT.SL));
    }
    return Math.hypot(Math.max(0, Math.abs(x) - COURT.SW), Math.max(0, Math.abs(y) - COURT.HL));
  }

  // The opponent's weaker wing as world x (+1/-1): narrower timing window
  // to start with, then whichever wing has missed more this match (a smarter
  // CPU trusts what it has seen sooner).
  function weakSideOf(g, opp) {
    const sc = g.scout[opp.side], k = 4 + 30 * (1 - g.cpuSmart);
    const rate = (w) => (sc[w].err + k * (opp.ch.window[w] < opp.ch.window[w === 'fh' ? 'bh' : 'fh'] ? 0.25 : 0.15)) / (sc[w].n + k);
    return (rate('fh') > rate('bh') ? 1 : -1) * opp.fwd;
  }

  // -1 (well ahead: play safe) .. +1 (behind: take risks), scaled by how
  // much the CPU thinks about the score.
  function scoreMood(g, c) {
    const m = g.match, s = c.side, o = 1 - s;
    let mood = clamp((m.games[o] - m.games[s]) * 0.25, -0.5, 0.5);
    // (a set down: more; in a tiebreak, the points are what's at stake)
    if (m.sets) mood += clamp((m.sets[o] - m.sets[s]) * 0.25, -0.25, 0.25);
    if (m.tiebreak) mood += clamp((m.points[o] - m.points[s]) * 0.1, -0.4, 0.4);
    else {
      if (m.points[s] >= 3 && m.points[s] - m.points[o] >= 2) mood -= 0.4;
      if (m.points[o] >= 3 && m.points[o] - m.points[s] >= 2) mood += 0.4;
    }
    return clamp(mood, -1, 1) * g.cpuSmart;
  }

  // The CPU picks a shot the way its character plays (`ch.tactics`), with a
  // plan for the point (`tactics.patterns`): work the weak wing then switch
  // to the open court, run them side to side, or hit behind them as they recover.
  function cpuChooseShot(g, c) {
    const opp = g.players[1 - c.side];
    const b = g.ball;
    const fwd = c.fwd;
    const T = c.ch.tactics;
    const smart = g.cpuSmart;
    const slack = c.plan ? c.plan.slack : 0;
    const edge = COURT.SW - 0.45;
    const mood = scoreMood(g, c);
    let pace = rand(T.pace[0], T.pace[1]) * g.cpuPace * (1 + 0.05 * mood);
    if (slack < 0.2) pace *= 0.75;
    // a low ball (dug out of a drop shot, say) has to be lifted, not hit
    if (b.pos.z < 0.5) pace *= 0.6;
    let spinDir = (b.pos.z < 0.42 || slack < 0.05) ? -1 : (Math.random() < T.slice ? -1 : 1);
    const weakSide = weakSideOf(g, opp);
    const away = opp.x > 0 ? -1 : 1;
    const oppAtNet = -opp.fwd * opp.y < NET_ZONE;
    const oppDeep = -opp.fwd * opp.y > 12.5;
    const fromNet = -fwd * c.y;
    // how far they'd have to come for a drop shot: a smart CPU only plays one
    // when that's well over its own distance from the net
    const dropRoom = -opp.fwd * opp.y + 0.8 * Math.abs(opp.x);
    // a tired opponent gets run from side to side
    const oppTired = staminaF(opp) < 0.4;
    if (c.pattern === null) c.pattern = Math.random() < smart * 0.8 ? T.patterns[Math.floor(Math.random() * T.patterns.length)] : '';
    const sc = g.scout[opp.side];
    // someone who keeps coming in gets lobbed more
    const netRate = sc.points > 4 ? sc.net / sc.points : 0;
    // a rally that drags on: it stops waiting for a miss and goes after it
    const drag = clamp((c.shotN - PATIENCE) / PATIENCE, 0, 1) * smart;
    let tx, lob = false, depth = g.cpuDepth, touch = false, pass = false, feet = false, dropped = false;
    if (oppAtNet) {
      // they're at the net: lob over them or pass them
      if (Math.random() < T.lob * (1 + 2 * smart * netRate)) { lob = true; tx = rand(-1.5, 1.5); }
      else if (T.pass && b.pos.z > 0.3) {
        // a passer means one of two things by it (they differ in intention
        // only, never in timing). Low, dropping at the feet (T.feet), at
        // someone still on the way in: they have to dig it up, and the next
        // ball is the pass.
        const from = -opp.fwd * opp.y, coming = clamp((from - 3.5) / 2, 0, 1);
        pass = true; spinDir = 1;
        if (Math.random() < T.feet * coming) {
          feet = true; pace = 0.9; tx = opp.x + (opp.moving ? opp.dirX * 0.5 : 0) + rand(-0.4, 0.4);
          depth = clamp((from + 0.8 - 3.2) / (COURT.HL - 2.1 - 3.2), 0, 1);
        } else {
          // Or hard and wide, into whichever gap will be bigger by the time
          // the ball gets level with them, far enough inside the line to
          // survive his own timing. In a hurry he takes pace off, so that it
          // dips instead.
          depth = lerp(0.45, 0.85, clamp((slack - 0.1) / 0.3, 0, 1));
          pace = T.pass * g.cpuPace * (b.pos.z < 0.5 ? 0.7 : 1);
          const ahead = opp.x + (opp.moving ? opp.dirX * 0.8 : 0);
          const gap = (x) => Math.abs(c.x + (x - c.x) * (opp.y - c.y) / (fwd * COURT.HL * 0.85 - c.y) - ahead);
          const line = edge * rand(0.87, 0.95);
          tx = gap(line) > gap(-line) ? line : -line;
        }
      } else { tx = away * edge * rand(0.75, 1); pace = Math.max(pace, 0.7); }
    } else if (oppDeep && fromNet < T.dropFrom && dropRoom > fromNet + DROP_EDGE * smart && slack > 0.3 && b.pos.z > 0.6 && (c.plan && c.plan.drop || Math.random() < T.drop * (0.4 + smart) + 0.12 * drag)) {
      // they're camped deep and this ball is close enough in: drop it short
      // (one he stepped in for, cpuPlan, he always plays)
      touch = dropped = true; depth = 0.12; pace = 0.15; spinDir = -1; tx = away * rand(0.5, 2);
    } else if (Math.abs(c.x) > 2.2 && slack > 0.25 && b.pos.z > 0.5 && Math.random() < T.angle * (0.4 + smart)) {
      // pulled wide: answer with a short cross-court angle
      touch = true; depth = 0.55; tx = -Math.sign(c.x) * edge;
    } else if (c.pattern === 'mix' && c.shotN > 0 && Math.random() < 0.7) {
      // never the same ball twice: a low slice, then a hard flat one, then a
      // high heavy one, moving it about
      const k = c.shotN % 3;
      if (k === 1) { spinDir = -1; pace = T.pace[0]; } else { spinDir = 1; pace = k === 2 ? T.pace[1] * g.cpuPace : pace; }
      tx = (k === 2 ? away : -(Math.sign(c.lastTx) || -weakSide)) * edge * rand(0.6, 0.85);
    } else if (c.pattern === 'heavy' && slack > 0.15 && Math.random() >= drag) {
      // his big forehand, heavy and high into the weaker wing, until it earns
      // a way in to the net
      tx = weakSide * edge * rand(0.6, 0.85); spinDir = 1; pace = Math.max(pace, 0.7 * g.cpuPace);
    } else if (c.pattern === 'cage' && Math.abs(opp.x) <= 3 && Math.random() < 0.8 * (1 - drag)) {
      // backhand to backhand, over and over, until they go for too much
      const bhSide = -opp.fwd;
      tx = bhSide * edge * rand(0.55, 0.8);
    } else if (Math.abs(opp.x) > (oppTired ? 1 : 1.8) && Math.random() < T.openCourt + (oppTired ? 0.3 : 0)) {
      tx = away * edge * rand(0.7, 1);            // into the open court
    } else if (c.pattern === 'pressure') {
      // two or three at the weak wing, then the open court
      tx = (c.shotN < 2 ? weakSide * rand(0.5, 0.75) : away * rand(0.7, 0.9)) * edge;
    } else if (c.pattern === 'sideToSide') {
      tx = -(Math.sign(c.lastTx) || -weakSide) * edge * rand(0.55, 0.75);
    } else if (c.pattern === 'behind' && opp.moving && Math.abs(opp.dirX) > 0.6) {
      tx = -Math.sign(opp.dirX) * edge * rand(0.5, 0.75);   // back where they came from
    } else if (Math.random() < T.weakWing + smart * 0.2) {
      tx = weakSide * edge * rand(0.55, 0.9);     // at the weaker wing
    } else if (Math.abs(c.x) > 0.8 && Math.random() < T.cross) {
      // the rally ball: cross-court, over the low middle of the net and
      // into the longest stretch of court
      tx = -Math.sign(c.x) * edge * rand(0.45, 0.9);
    } else {
      tx = rand(-edge, edge) * 0.8;
    }
    // A high, heavy ball taken above the shoulder from near the baseline (a
    // moonball). Going for the lines off it hands the point away, so a
    // smart CPU punishes it with pace into the open court, a good way from
    // the middle but well inside the line (Pro wider than Club), and a
    // weaker one rolls it back deep. Either way it's hit as
    // a normal drive (roll), not a power shot: a run of those drains stamina,
    // so a player lobbing every ball used to wear the CPU out.
    const highDeep = b.bounces > 0 && b.pos.z > POWER_Z + 0.1 && fromNet > 10;
    let punish = false;
    if (highDeep && !lob && !touch && !pass) {
      if (Math.random() < g.cpuSmart) { punish = true; pace = Math.max(pace, T.pace[1] * g.cpuPace); tx = away * edge * rand(0.6, 0.75) * (0.6 + 0.4 * g.cpuSmart); }
      else pace = Math.min(pace, T.pace[0]);
    }
    // Set under a high, slowish ball on his jumping wing that he meant to
    // jump at (cpuPlan): jump into it, hard into the open court.
    // (it wins over a lob, a drop or a pass picked above: he's already on
    // his way up)
    const jump = !!(c.plan && c.plan.jump && jumpable(g, c, c.plan.wing, b.pos, { pace: 1, spinDir: 1 }));
    if (jump) lob = touch = pass = feet = false;
    // (a jump is a putaway: nobody jumps to hit it down the middle, so it
    // goes wide into the open court)
    if (jump) { punish = true; spinDir = 1; depth = 1; pace = 1; tx = away * edge * rand(0.8, 0.95); }
    // an easy ball with plenty of time: go for it, away from them
    let goFor = !jump && !lob && !touch && !pass && !highDeep && slack > 0.6 && b.pos.z > 0.8;
    if (goFor) { pace = Math.max(pace, T.pace[1] * g.cpuPace); tx = away * edge * 0.85; }
    // Stronger levels also finish points: a ball with time to set up, or an
    // opponent pulled out of position, gets hit near the line away from them.
    const attack = g.cpuAttack * T.attack * (Math.abs(opp.x) > 1.8 ? 1.5 : 1) * (1 + 0.3 * mood) * (1 + 2 * drag);
    let aggr = false;
    if (!jump && !lob && !touch && !pass && !goFor && !highDeep && slack > 0.3 && b.pos.z > 0.6 && Math.random() < attack) {
      goFor = true; aggr = true;
      pace = Math.max(pace, Math.min(1, T.pace[1] + 0.15));
      tx = away * edge * rand(0.75, 0.9);
    }
    // well ahead: a bit more margin
    if (!jump && !goFor && !touch && !pass && !highDeep) tx *= T.safe * (1 + 0.1 * Math.min(0, mood));
    if (slack < 0.2 && !lob && !pass) tx *= 0.5;           // stretched: play it back through the middle
    // A wall (T.wall) at full stretch doesn't drive it: he floats it back
    // high and deep, to buy time to get back.
    const float = T.wall && slack < FLOAT_SLACK && !lob && !touch && !pass && !oppAtNet && b.pos.z < c.ch.overheadZ;
    const best = clamp((smart - 0.55) / 0.45, 0, 1);       // above Club he digs them out better: steadier, and fewer sit up short
    if (float) { pace = Math.min(pace, 0.25); depth = Math.random() < lerp(T.wallShort[0], T.wallShort[1], best) ? 0.45 : 0.9; if (depth < 0.5) tx *= 0.4; }
    // When to come in follows the pros (approachChance): mostly off a short
    // ball, a slice, or the reply to a first serve, and when the ball comes
    // to the middle after he has pulled them wide. Only with time to set up.
    let approach = false;
    const sneak = !jump && !lob && !touch && !pass && !oppAtNet && T.approach > 0 && fromNet < 13.5 && b.pos.z > 0.6 &&
      slack > 0.15 + APPROACH_SLACK * smart && Math.random() < approachChance(g, c, T);
    if (sneak) {
      approach = true;
      pace = Math.max(pace, 0.75 * g.cpuPace); tx = (Math.abs(opp.x) > 2 ? away : weakSide) * edge * rand(0.75, 0.9); spinDir = 1; depth = 1;
    }
    // At the net with a ball out of the air: finish the point (T.finish)
    // instead of keeping it in play. Firm and right out wide: that beats
    // anyone off the middle, and drags someone in the middle wide enough for
    // the next one. Now and then a low one is dropped dead over the net. A hard, low one is mostly just blocked back.
    const finish = T.finish > 0 && b.bounces === 0 && fromNet < NET_COMMIT && !oppAtNet && !lob &&
      Math.random() < T.finish * (0.4 + 0.6 * smart) * lerp(1, BLOCK, clamp((Math.hypot(b.vel.x, b.vel.y) - RUSHED) / 5, 0, 1) * (b.pos.z < POWER_Z ? 1 : 0.4));
    if (finish) {
      const smash = b.pos.z >= c.ch.overheadZ;
      // behind someone on the run, else away from them; someone standing in
      // the middle has to guess
      const to = opp.moving && Math.abs(opp.dirX) > 0.6 && opp.v > 2.5 && Math.random() < 0.35 ? -Math.sign(opp.dirX)
        : Math.abs(opp.x) < 0.7 ? (Math.random() < 0.5 ? -1 : 1) : away;
      touch = pass = false; approach = false; spinDir = 1; tx = to * edge * rand(0.95, 1);
      if (smash) { pace = 1; depth = rand(0.5, 0.9); }
      else if (b.pos.z >= POWER_Z) { pace = 1; depth = rand(0.5, 0.8); }
      else if (oppDeep && Math.random() < 0.2) { touch = true; pace = 0.1; depth = 0.02; spinDir = -1; tx = to * edge * rand(0.4, 0.8); }
      else { pace = rand(0.75, 1); depth = rand(0.35, 0.8); }
    }
    const curve = touch || finish ? 0 : rand(-0.25, 0.25);
    const wing = (b.pos.x - c.x) * fwd >= -0.05 ? 'fh' : 'bh';
    let input = null;
    for (let i = 0; i < 6; i++) {
      // the CPU plays with a safe margin over the net
      input = { aim: 0, landX: tx, pace, over: 0, jump, spinDir, curve: pass ? 0 : curve, lob, clear: feet ? 0.12 : pass || finish || jump ? 0.35 : float ? FLOAT_CLEAR : 0.8, depth, roll: highDeep && !jump, steady: float ? lerp(T.wall[0], T.wall[1], best) : finish ? FINISH_ERR : 1, pass, float, memo: {} };
      const seen = { ...input, seen: STRETCH_SEEN };
      const lands = (err) => landsIn(c, computeShot(g, c, seen, err));
      // Going for a winner, it picks a shot that still goes in when mistimed
      // by a share of its usual error (more for a smarter CPU): it wins the
      // point with pace and angle, not by aiming at the lines and missing.
      // The same goes for any ball that's easy to hit (see cpuEase): the
      // easier it is, the more of its own error the CPU allows for, so it
      // can't be beaten by feeding it soft balls and waiting for a miss.
      // And a smart CPU plays within itself when it's tired.
      // (a jumping shot is a calculated risk: it only has to survive a
      // smaller share of its error)
      const guard = jump ? JUMP_GUARD[0] + JUMP_GUARD[1] * smart : Math.max(pass ? (T.passGuard !== undefined ? T.passGuard : 0.4 + 0.6 * smart) : 0, aggr ? ATTACK_GUARD : goFor || punish || approach || finish ? 0.4 + 0.3 * smart : 0, cpuEase(g, c) * (0.7 + 0.3 * smart),
        smart * (1 - staminaF(c)));
      const e = guard * input.steady * cpuTimingError(g, c, wing, pace, jump && pace >= JUMP_PACE);
      if (lands(0) && (!e || (lands(e) && lands(-e)))) break;
      // (a jumping shot gives up only a little pace, never its width. Once
      // he's set up for it and is leaving the ground, he goes through with
      // it, at the risk of missing: falling back to a soft rally ball then
      // looked like a floaty jump)
      if (jump) {
        if (i < 3) { pace = Math.max(JUMP_PACE, pace - 0.07); continue; }
        break;
      }
      // (a pass is no use through the middle: give up pace before width)
      pace = Math.max(finish && touch ? 0 : 0.15, pace - (pass || finish ? 0.08 : 0.12));
      tx *= pass || finish ? 0.94 : 0.7;
    }
    c.shotN++;
    c.lastTx = tx;
    // (pros follow about a third of their drop shots from the back in: T.dropIn)
    if (approach || (dropped && Math.random() < T.dropIn)) c.netSpot = true;   // where to, once the shot is struck: see netCover
    return input;
  }

  // Serve to a spot: out wide, at the body or down the T. Second serves go
  // safely to the weaker wing; a smarter CPU leans on that wing more, and
  // goes bigger when it's well ahead in the game.
  function cpuChooseServe(g, c) {
    const first = g.match.firstServe;
    const opp = g.players[1 - c.side], T = c.ch.tactics, box = g.serveBox;
    const mood = scoreMood(g, c);
    let pace = (first ? rand(0.7, 1.0) * (1 - 0.1 * mood) : rand(0.35, 0.6)) * g.cpuPace;
    // second serves keep more margin from the lines
    const wide = box.sign * (COURT.SW - (first ? 0.8 : 1.3)), middle = box.sign * (first ? 0.5 : 1);
    // the weak wing is out wide when it's on the box's outer side
    const weakTarget = weakSideOf(g, opp) === box.sign ? wide : middle;
    let target;
    if (!first || Math.random() < g.cpuSmart * 0.4) target = weakTarget;
    else {
      const r = Math.random();
      target = r < T.serveWide ? wide : r < T.serveWide + 0.2 ? clamp(opp.x, -COURT.SW + 0.6, COURT.SW - 0.6) : middle;
    }
    const spinDir = first && Math.random() < 0.6 ? -1 : 1;
    const curve = rand(-0.3, 0.3);
    const inBox = (land) => CT.inServiceBox(land.x, land.y, { side: box.side, sign: box.sign }) &&
      Math.abs(land.x) > 0.15 && Math.abs(land.x) < COURT.SW - 0.15 && Math.abs(land.y) < COURT.SL - 0.2;
    let input = null;
    for (let i = 0; i < 8; i++) {
      // the aim that lands closest to the target, among those that land in
      // (the landing moves steadily with the aim, so home in on it rather
      // than trying every aim: a few solves instead of seventeen)
      let best = null, lo = -0.8, hi = 0.8;
      for (let k = 0; k < 7; k++) {
        const aim = (lo + hi) / 2;
        const inp = { aim, pace, over: 0, spinDir, curve };
        const shot = computeShot(g, c, inp, 0);
        const land = CT.flight(shot.pos, shot.vel, shot.spin, shot.side).land;
        if (c.fwd * (land.x - target) < 0) lo = aim; else hi = aim;
        if (!inBox(land)) continue;
        const d = Math.abs(land.x - target);
        if (!best || d < best.d) best = { d, inp };
      }
      if (best) { input = best.inp; break; }
      pace = Math.max(0.2, pace - 0.1);
    }
    if (!input) input = { aim: 0, pace, over: 0, spinDir, curve };
    // Serve and volley, shaped like the pros' (Match Charting, men 2015 on):
    // they follow 5.9% of first serves in, most often the wide one, and 2.5%
    // of seconds. T.serveVolley is his rate on first serves.
    const sv = Math.abs(target) > COURT.SW / 2 ? (first ? 1.42 : 0.58) : (first ? 0.63 : 0.35);
    if (Math.random() < T.serveVolley * sv) c.netSpot = true;
    // Timing on the toss, so some serves miss: a big first serve is mistimed
    // more often than a careful second one.
    const W = windowFor(c, 'fh');
    input.err = (Math.random() + Math.random() - 1) * W * (first ? 2.6 * pace : 1.1);
    return input;
  }

  // How likely (per shot) a CPU is to come in behind this one, from where
  // pros do (Match Charting Project, men 2015 on, 2.2 million baseline
  // shots: 4.9% of them are approaches). Each factor is how much likelier
  // than average they come in, and T.approach is his own average:
  // - the ball they sent him: short (inside the service line) 2.5, mid 0.9,
  //   deep (back half of the backcourt) 0.25; a slice 3.4, else 0.7
  // - they hit it from wide and it comes to the middle 1.7; from wide to a
  //   side 0.55; from the middle to the middle 0.65, or to a side 0.15
  // - his forehand 1.35, backhand 0.55
  // - the reply to his own first serve 3, his second 0.95, later 0.65
  // - a return: first serve 0.03, second 0.25 (nothing else counted)
  // A baseliner (T.approachMin) only comes in when it all adds up to that much.
  function approachChance(g, c, T) {
    const land = g.predLand, ls = g.lastShot, b = g.ball;
    if (!land || !ls) return 0;
    // a return: pros come in behind 0.13% of first-serve returns, 1.2% of seconds
    if (g.shots === 1) return T.approachMin ? 0 : Math.min(0.8, T.approach * (g.match.firstServe ? 0.03 : 0.25) * g.cpuSmart);
    const deep = Math.abs(land.y), mid = Math.abs(land.x) < MIDDLE, wide = Math.abs(ls.x) >= MIDDLE;
    const f = (deep < COURT.SL ? 2.5 : deep < BACK_HALF ? 0.9 : 0.25) * (b.spin < 0 ? 3.4 : 0.7) *
      (wide ? (mid ? 1.7 : 0.55) : (mid ? 0.65 : 0.15)) *
      ((b.pos.x - c.x) * c.fwd >= 0 ? 1.35 : 0.55) *
      (g.shots === 2 && g.server === c.side ? (g.match.firstServe ? 3 : 0.95) : 0.65);
    // (a weaker CPU picks its moments worse, so it comes in less: cpuSmart)
    return f < (T.approachMin || 0) ? 0 : Math.min(0.8, T.approach * f * g.cpuSmart);
  }

  // How easy the ball at the CPU's racket is to hit, 0..1: 1 is a slow ball
  // at a comfortable height with time to set up for it. A fast ball, a
  // low or shoulder-high one, or one the CPU only just reaches is 0.
  function cpuEase(g, c, jump) {
    const b = g.ball, slack = c.plan ? c.plan.slack : 0, z = b.pos.z - (jump ? JUMP_LIFT : 0);
    const v = Math.hypot(b.vel.x, b.vel.y, b.vel.z);
    return clamp((slack - 0.1) / 0.3, 0, 1) * clamp(1 - (v - 12) / 8, 0, 1) *
      clamp(1 - (Math.abs(z - 1.0) - 0.25) / 0.5, 0, 1);
  }

  // How far off its timing the CPU is from being rushed or tired, in seconds
  // (cpuHit picks whether that's early or late).
  // `pace` is the pace the CPU chose for this shot: going big is riskier.
  // (jump: as a jumping shot, which meets the ball higher off the ground but
  // no higher on the body)
  function cpuTimingError(g, c, wing, pace, jump) {
    const slack = c.plan ? c.plan.slack : 0;
    let n = slack >= 0.5 ? 0 : ((0.5 - slack) / 0.5) * 1.4;
    n += Math.pow(pace, 3) * 0.8;
    n += Math.abs(g.ball.pos.z - (jump ? JUMP_LIFT : 0) - 1.0) * 0.6;
    n += (1 - staminaF(c)) * 0.5;
    // smashing while still backpedalling (chasing down a lob) is hard to time
    if (g.ball.pos.z >= c.ch.overheadZ && c.moving && c.dirY * c.fwd < -0.5) n += 0.8;
    // pace on the incoming ball rushes the swing too
    const v = Math.hypot(g.ball.vel.x, g.ball.vel.y, g.ball.vel.z);
    n += Math.max(0, (v - 16) / 10) * 0.6;
    // an easy ball is timed better, however hard the CPU swings at it
    n = Math.min(n, 1.6) * (1 - EASY * cpuEase(g, c, jump));
    // g.cpuErr sets the difficulty, and g.cpuErrFast the same for hard-hit
    // balls. Every level times those better than its cpuErr: cpuEase never
    // helps against pace, and a mistimed reply to it goes long or into the
    // net, so without this hitting every ball hard would beat every level.
    const fast = clamp((v - 16) / 8, 0, 1);
    const err = g.cpuErrFast ? g.cpuErr + (g.cpuErrFast - g.cpuErr) * fast : g.cpuErr;
    // All of this is how far off the ball it is, in windows, so it's given in
    // seconds for the ball's speed (see CPU_SPEED_WIN).
    return n * err * c.ch.tactics.err * windowFor(c, wing) * clamp(speedWindow(ballSpeed(g.ball)), CPU_SPEED_WIN[0], CPU_SPEED_WIN[1]);
  }

  // Hit the CPU's chosen shot. A mistimed shot that would miss doesn't
  // always miss: some are shanked short into the middle of the court, a
  // sitter for the opponent to attack.
  function cpuHit(g, c) {
    const input = cpuChooseShot(g, c);
    const wing = (g.ball.pos.x - c.x) * c.fwd >= -0.05 ? 'fh' : 'bh';
    // Mistiming goes both ways: a late forehand is pushed to the hitter's
    // right and an early one pulled across to the left (the other way round
    // on the backhand). Always late, every rally ball drifted back down the line.
    const err = cpuTimingError(g, c, wing, input.pace, input.jump && input.pace >= JUMP_PACE) * input.steady * (Math.random() < CPU_EARLY ? -1 : 1);
    let shot = computeShot(g, c, input, err);
    const fl = CT.flight(shot.pos, shot.vel, shot.spin, shot.side);
    const goesIn = fl.netClear > 0 && c.fwd * fl.land.y > 0 && CT.inSingles(fl.land.x, fl.land.y);
    // (a jump that misses misses: it isn't shanked into a soft sitter)
    const r = goesIn || input.lob || shot.kind === 'jump' ? 1 : Math.random();
    if (r < 0.15) {
      shot = computeShot(g, c, { ...input, memo: undefined, depth: 0.45, pace: input.pace * 0.6, landX: input.landX * 0.3 }, err * 0.3);
    }
    applyShot(g, c, shot);
  }

  function cpuThink(g, c) {
    if (g.phase === 'preServe' && g.server === c.side && g.phaseWall > 1.1) requestToss(g, c.side);
  }

  // ---------------- simulation ----------------
  function pointTo(g, w, text, detail) {
    if (g.phase === 'pointOver' || g.phase === 'matchOver') return;
    // (a feed that misses the court doesn't count either way)
    // (our own shot that missed says how: 'Net' or 'Out', and where it landed;
    // a ball we never hit back is 'Missed')
    if (g.drill) {
      const ours = g.ball.lastHitter === 0;
      drillEnd(g, !ours && w === 0 ? null : w === 0, w === 0 || ours ? text : 'Missed', ours && w !== 0 ? g.ball.pos : null);
      return;
    }
    g.held = null;
    // an unforced miss counts against the wing it was hit with
    const ls = g.lastShot, sc = g.scout;
    if ((text === 'Out' || text === 'Net') && ls && ls.side === 1 - w && ls.kind !== 'serve') sc[ls.side][ls.wing].err++;
    for (const p of g.players) { sc[p.side].points++; if (p.seenAtNet) sc[p.side].net++; }
    // (server, shots in the rally and whether it was a tiebreak point are
    // for the achievements; games and points are the score after the point)
    const tiebreak = g.match.tiebreak;
    // who was a point from winning the match before this one
    const matchPoint = [0, 1].map((s) => CT.wouldWinMatch(g.match, s));
    const res = CT.awardPoint(g.match, w);
    g.phase = 'pointOver';
    g.phaseWall = 0;
    for (const p of g.players) { p.pending = null; pullUp(p); }
    emit(g, 'point', { winner: w, text, detail, result: res, server: g.server, shots: g.shots, tiebreak, games: g.match.games.slice(), points: g.match.points.slice(),
      format: CT.matchFormat(g.match), setLog: (g.match.setLog || []).map((x) => x.slice()),
      matchPoint, lineM: g.lineM, parked: g.players.map((p) => !!p.parked), run: g.players.map((p) => p.run) });
  }

  function fault(g, text) {
    const m = g.match;
    // (a ball machine serve that misses doesn't count either way)
    if (g.drill) { drillEnd(g, g.server === 1 ? null : false, text === 'Net' ? 'Net' : 'Fault', g.ball.pos); return; }
    if (m.firstServe) {
      m.firstServe = false;
      g.phase = 'fault';
      g.phaseWall = 0;
      emit(g, 'fault', { text });
    } else {
      pointTo(g, 1 - g.server, 'Double fault', text);
    }
  }

  // where and how hard (kmh) the ball met the net, for its sound
  function netAt(g) {
    const b = g.ball.pos;
    return { x: +b.x.toFixed(2), y: 0, z: +b.z.toFixed(2), kmh: Math.round((g.ball.netSpeed || 0) * 3.6) };
  }

  function onBounce(g) {
    const b = g.ball;
    g.marks.push({ x: b.pos.x, y: b.pos.y, age: 0 });
    emit(g, 'bounce', { x: b.pos.x, y: b.pos.y });
    judge(g, true);
  }

  // The ball ran into a parked car or the parapet (CT.hitScenery). Mid-rally
  // that's as good as a bounce out there: out if it hadn't bounced yet, and
  // a winner if it had.
  function onScenery(g, hit) {
    emit(g, 'thud', hit);
    judge(g, false);
  }

  // Did that step take the ball down past the deck, over the edge of the
  // roof? (Then it's gone: out, or a winner if it had bounced in.)
  const offRoof = (b, from) => b.pos.z < 0 && from.z >= 0;

  // The call when the ball meets the ground (ground) or anything else.
  function judge(g, ground) {
    const b = g.ball;
    if (g.phase !== 'rally') { b.bounces++; return; }
    const h = b.lastHitter, r = 1 - h;
    if (b.bounces === 0) {
      const inOppHalf = fwdOf(h) * b.pos.y > 0;
      if (ground && !b.netted && inOppHalf) {
        const box = b.isServe ? g.serveBox : null;
        g.lineM = CT.lineMargin(b.pos.x, b.pos.y, box);
        emit(g, 'lineCall', { m: g.lineM, x: b.pos.x, y: b.pos.y, vx: b.vel.x, vy: b.vel.y, box });
      }
      if (b.isServe) {
        if (b.netted || !inOppHalf) fault(g, 'Net');
        else if (!CT.inServiceBox(b.pos.x, b.pos.y, g.serveBox)) fault(g, 'Fault');
        else if (g.drill && h === 0) drillEnd(g, true, 'In', b.pos);
        else {
          b.bounces = 1;
          // (for the returner's scouting) how far from the centre line it landed, recent serves counting most
          const sc = g.scout[h];
          if (!sc.serve) sc.serve = newServeScout();
          const sv = sc.serve[g.serveBox.sign === g.players[r].fwd ? 'deuce' : 'ad'], u = Math.abs(b.pos.x);
          sv.u = sv.n ? sv.u + (u - sv.u) * 0.35 : u;
          sv.n++;
        }
        return;
      }
      if (b.netted || !inOppHalf) { pointTo(g, r, 'Net'); return; }
      if (!CT.inSingles(b.pos.x, b.pos.y)) { pointTo(g, r, 'Out'); return; }
      if (g.drill && h === 0) { drillEnd(g, true, 'In', b.pos); return; }
      b.bounces = 1;
      // (for the opponent's anticipation: cpuAnticipate)
      if (g.aimFrom) {
        const sc = g.scout[h], a = sc.aim || (sc.aim = newAimScout()), from = g.aimFrom;
        noteAim(a[from.wing], b.pos.x / COURT.SW);
        if (Math.abs(from.x) > OPEN_FROM) noteAim(a.open, -Math.sign(from.x) * b.pos.x / COURT.SW);
      }
      return;
    }
    b.bounces++;
    if (g.held) return;
    // An online guest may already have swung at this ball on their phone:
    // give their swipe time to arrive before calling it.
    const rp = g.players[r];
    if (g.control[r] === 'remote' && rp.cross && rp.cross.t >= g.lastHitT) {
      // (at least as long as for a typical ball: this is waiting out the network, too)
      const Wout = Math.max(outerWindow(rp, null), outerWindow(rp, null, ballSpeed(rp.cross.ball)));
      const until = rp.cross.t + Wout + LAG_ALLOW * g.timeScale;
      if (g.time < until) { g.held = { w: h, text: b.isServe ? 'Ace' : 'Winner', until }; return; }
    }
    pointTo(g, h, b.isServe ? 'Ace' : 'Winner');
  }

  // Start a lunge (see LUNGE_MAX) if the ball is about to pass p out of
  // reach of where running on gets them, and a lunge can get them there.
  function checkLunge(g, p) {
    if (g.phase !== 'rally' || !incomingTo(g, p) || lunging(g, p) || g.time < p.recoverUntil) return;
    if (g.time < p.reactUntil || jumping(g, p) || g.time < p.gassedUntil) return;
    // (no lunging at a serve: the returner just reaches for it, so a serve
    // past their reach is an ace, as it was before lunges)
    if (g.ball.isServe) return;
    if (g.control[p.side] === 'cpu' && !c_hasPlan(p)) return;
    const c = predictCross(g, p, LUNGE_T);
    if (!c || c.z > p.ch.maxZ) return;
    const R = p.ch.reach, side = Math.sign(c.x - p.x), sp = moveSpeed(p);
    // where running on (to where they're heading) gets them by then
    const vx = p.moving ? p.v * p.dirX * side : 0, toward = Math.max(0, side * (p.tx - p.x));
    const run = Math.min(toward, Math.max(0, Math.min(sp, vx + ACCEL * c.t) * c.t));
    // (only for a ball they'd otherwise miss or frame; then it goes for LUNGE_AT)
    if (Math.abs(c.x - p.x) - run <= R - FRAME) return;
    const need = Math.abs(c.x - p.x) - run - R * LUNGE_AT;
    const can = Math.min(LUNGE_MAX, LUNGE_V * c.t), len = Math.min(need, can);
    // (short of it even after the lunge: only if the ball is still in reach)
    if (need - len > R * (1 - LUNGE_AT)) return;
    p.lungeX = p.x + side * (run + len);
    p.lungeV = (run + len) / c.t;
    p.lungeQ = len / LUNGE_MAX;
    p.lungeFrom = g.time; p.lungeSide = side;
    p.lungeUntil = g.time + c.t + 0.05;
    p.recoverUntil = p.lungeUntil + LUNGE_REC[0] + LUNGE_REC[1] * p.lungeQ;
    p.stamina = Math.max(0, p.stamina - LUNGE_COST * p.lungeQ);
  }

  function updatePlayers(g, dt) {
    for (const p of g.players) {
      p.anim += dt;
      if (p.swing >= 0) { p.swing += dt / 0.28; if (p.swing > 1.2) p.swing = -1; }
      const dx = p.tx - p.x, dy = p.ty - p.y;
      const d = Math.hypot(dx, dy);
      const sp = moveSpeed(p);
      if (g.time < p.gassedUntil && !jumping(g, p)) {
        // out of breath after a jump they couldn't afford: rooted to the
        // spot, getting it back
        p.v = 0; p.moving = false;
        if (g.phase === 'rally') p.stamina = Math.min(p.cap, p.stamina + STAMINA_STILL * dt);
        continue;
      }
      if (g.time < p.lungeUntil) {
        // lunging: a quick step straight across at the ball
        const left = p.lungeX - p.x, step = Math.min(Math.abs(left), p.lungeV * dt);
        p.x += Math.sign(left) * step;
        p.dirX = Math.sign(left) || p.dirX; p.dirY = 0; p.v = step > 0 ? Math.min(p.lungeV, moveSpeed(p)) : 0;
        p.moving = step > 0;
        p.tx = p.x; p.ty = p.y;
        if (g.phase === 'rally') { p.run += step; p.stamina = Math.max(0, p.stamina - step * p.ch.drain); }
        continue;
      }
      if (g.time < p.recoverUntil) {
        // after a lunge: planted, getting their feet back under them, then
        // running again from a standstill
        p.v = 0; p.moving = false;
        continue;
      }
      if (jumping(g, p)) {
        // off the ground, then landing: carried on the way they were
        // going (slowing once down), with no turning or speeding up
        if (g.time >= p.jumpAt + JUMP_AIR) p.v = Math.max(0, p.v - ACCEL * dt);
        const step = p.v * dt;
        p.x += p.dirX * step; p.y += p.dirY * step;
        p.moving = p.v > 0.05;
        continue;
      }
      if (p.braking) {
        // pulling up: slowing on the line they were running, to a stop
        p.v = Math.max(0, p.v - ACCEL * dt);
        const step = p.v * dt;
        p.x += p.dirX * step; p.y += p.dirY * step;
        p.tx = p.x; p.ty = p.y;
        p.moving = p.v > 0.05;
        if (!p.moving) { p.braking = false; p.v = 0; }
        if (g.phase === 'rally') { p.run += step; p.stamina = Math.max(0, p.stamina - step * p.ch.drain); }
        continue;
      }
      if (d > 0.02 && g.time >= p.reactUntil) {
        const ux = dx / d, uy = dy / d;
        // turning sharply means slowing down first
        if (ux * p.dirX + uy * p.dirY < 0.3) p.v *= 0.3;
        p.dirX = ux; p.dirY = uy;
        p.v = Math.min(sp * backF(uy, p.fwd), p.v + ACCEL * dt);
        const step = Math.min(d, p.v * dt);
        p.x += ux * step; p.y += uy * step;
        p.moving = true;
        // (for the achievements) ran out past the yellow line into the parking bays
        if (g.phase === 'rally' && !p.parked && Math.abs(p.x) > COURT.PARK) {
          p.parked = true;
          emit(g, 'parked', { side: p.side });
        }
        if (g.phase === 'rally') {
          p.run += step;
          p.stamina = Math.max(0, p.stamina - step * p.ch.drain);
          p.cap = Math.max(45, 100 - (p.run - p.rest) * p.ch.capDrain);
          p.stamina = Math.min(p.stamina, p.cap);
        }
      } else {
        p.moving = false;
        if (d <= 0.02) p.v = 0;
        // catching your breath mid-rally; between points the fixed breather
        // in startPoint is all you get
        if (g.phase === 'rally') p.stamina = Math.min(p.cap, p.stamina + STAMINA_STILL * dt);
      }
    }
  }

  // The ball reaching the contact plane of a player it's heading to: note
  // where it was (the spot a swing is judged against), then `onCross`
  // decides what happens; it returns true once the ball has been hit.
  function checkCrossings(g, onCross) {
    const b = g.ball;
    for (const p of g.players) {
      if (!incomingTo(g, p) || p.fwd * b.pos.y > 0) { p.prevRel = null; continue; }
      const rel = p.fwd * b.pos.y - (p.fwd * p.y + CONTACT_AHEAD);
      if (p.prevRel !== null && p.prevRel > 0 && rel <= 0) {
        p.cross = { t: g.time, x: b.pos.x, y: b.pos.y, z: b.pos.z, ball: CT.cloneBall(b), px: p.x, py: p.y };
        if (onCross(g, p)) return;
      }
      p.prevRel = rel;
    }
  }
  // in a real match: the CPU swings, or a player's early swipe is played
  function crossPlay(g, p) {
    const b = g.ball;
    if (g.control[p.side] === 'cpu') {
      if (c_hasPlan(p) && canReach(g, p) && Math.abs(b.pos.x - p.x) <= cpuReach(g, p)) { cpuHit(g, p); return true; }
      // got there a step too late: lunge for it anyway
      if (c_hasPlan(p) && Math.abs(b.pos.x - p.x) <= p.ch.reach + 1.2 && b.pos.z <= p.ch.maxZ + 0.5) swingMiss(g, p, 'Out of reach');
    } else if (p.pending) {
      const err = p.pending.err !== undefined ? p.pending.err : p.pending.t - g.time;
      const input = p.pending.input;
      p.pending = null;
      tryHit(g, p, input, err);
      return true;
    }
    return false;
  }
  // on the guest's copy: only its own early swipe, shown at once
  function crossRemote(g, p) {
    if (!p.pending) return false;
    const pd = p.pending;
    p.pending = null;
    predictHit(g, p, pd.input, pd.err);
    return true;
  }
  function c_hasPlan(p) { return !!p.plan && !p.leaving; }

  // The guest's copy between snapshots: ball flight and running only, plus the
  // moments its swipe timing is judged against (toss peak, contact plane).
  function stepRemote(g, dt) {
    g.time += dt;
    updatePlayers(g, dt);
    const b = g.ball;
    if (!b.active) return;
    const vz = b.vel.z;
    // this phone's own shot waiting on the racket (SHOT_SHARE)
    if (g.ballWait > 0) { g.ballWait -= dt; return; }
    const from = { x: b.pos.x, y: b.pos.y, z: b.pos.z };
    const ev = CT.stepBall(b, dt);
    CT.hitScenery(b, from);   // (the host calls it, and makes the sound: its 'thud')
    if (g.phase === 'toss' && vz > 0 && b.vel.z <= 0) g.peakT = g.time;
    if (ev === 'bounce' && g.phase === 'rally') b.bounces++;
    checkCrossings(g, crossRemote);
  }

  function stepOnce(g, dt) {
    if (g.remote) { stepRemote(g, dt); return; }
    g.time += dt;
    cpuAnticipate(g);
    for (const p of g.players) checkLunge(g, p);
    updatePlayers(g, dt);
    const b = g.ball;
    if (g.ballWait > 0) g.ballWait -= dt;   // the guest's shot waiting on the racket (SHOT_SHARE)
    else if (b.active) {
      const vzBefore = b.vel.z, from = { x: b.pos.x, y: b.pos.y, z: b.pos.z };
      const ev = CT.stepBall(b, dt);
      const hit = CT.hitScenery(b, from);
      if (g.phase === 'toss') {
        if (vzBefore > 0 && b.vel.z <= 0) {
          g.peakT = g.time;
          g.peakBall = CT.cloneBall(b);
          // (and the ball machine, in a return drill: a CPU serve, always well timed)
          const machine = !!g.drill && g.server === 1;
          if (g.control[g.server] === 'cpu' || machine) {
            const c = g.players[g.server];
            const input = cpuChooseServe(g, c);
            if (machine) { input.err = 0; c.netSpot = null; }
            applyShot(g, c, computeShot(g, c, input, input.err));
          }
        } else if (b.vel.z < 0 && b.pos.z < 1.25) {
          emit(g, 'whiff', { side: g.server, reason: 'Re-toss' });
          startPoint(g, true, true);
        }
        return;
      }
      if (ev === 'net') { emit(g, 'net', netAt(g)); easeOff(g); }
      if (ev === 'bounce') onBounce(g);
      if (hit) onScenery(g, hit);
      if (offRoof(b, from)) judge(g, false);
      if (g.phase === 'rally') checkCrossings(g, crossPlay);
      // (off the roof and on its way down to the street)
      if (b.pos.z < -3) b.active = false;
    }
    if (g.held && g.phase === 'rally' && g.time >= g.held.until) pointTo(g, g.held.w, g.held.text);
    for (const p of g.players) if (g.control[p.side] === 'cpu') cpuThink(g, p);
  }

  function update(g, wallDt) {
    wallDt = Math.min(wallDt, 0.05);
    g.wall += wallDt;
    g.phaseWall += wallDt;
    if (g.phase === 'preServe' || g.phase === 'toss') g.serveWait += wallDt;
    g.acc += wallDt * g.timeScale;
    while (g.acc >= PHYS.DT) { stepOnce(g, PHYS.DT); g.acc -= PHYS.DT; }
    for (const mk of g.marks) mk.age += wallDt;
    g.marks = g.marks.filter((mk) => mk.age < 1.2);
    updateView(g, wallDt);
    if (g.ball.active) {
      g.trail.push({ ...g.view.pos });
      if (g.trail.length > 16) g.trail.shift();   // (drawn 10 long, all 16 behind a fast shot)
    }
    if (g.remote) return;
    if (g.serveClock && g.phase === 'preServe' && g.control[g.server] !== 'cpu' && g.serveWait > g.serveClock) {
      fault(g, 'Serve clock');
    }
    if (g.phase === 'fault' && g.phaseWall > 1.1) {
      // (second serve: the returner may step in for it, see secondIn)
      g.match.firstServe = false;
      startPoint(g, true);
    }
    if (g.phase === 'feed' && g.phaseWall > 0.9) feedBall(g);
    if (g.drill && g.server === 1 && g.phase === 'preServe' && g.phaseWall > 1.1) requestToss(g, 1);
    if (g.phase === 'pointOver' && g.phaseWall > (g.drill ? 1.3 : 1.9)) {
      if (g.match.over) { g.phase = 'matchOver'; emit(g, 'matchOver', { winner: g.match.winner }); }
      else startPoint(g, false);
    }
  }

  // Where the ball is drawn. Offline that's simply where it is. Online, the
  // other phone's shots arrive a trip late, so:
  // - a ball that reaches the other player (where they could hit it) slows
  //   down at their racket while their swipe is on its way, instead of
  //   flying on past them;
  // - when the real ball jumps (their shot arrived, or the host's state did),
  //   the drawn ball glides onto it in a fraction of a second instead of
  //   teleporting.
  function updateView(g, wallDt) {
    const b = g.ball;
    const v = g.view || (g.view = { pos: { ...b.pos }, o: { x: 0, y: 0, z: 0 }, last: null, step: null, hold: null });
    let target = b.pos;
    const online = g.remote || g.control.includes('remote');
    if (online && g.phase === 'rally' && wallDt > 0) {
      const rp = g.players.find((p) => g.control[p.side] === 'remote' && incomingTo(g, p) && p.cross && p.cross.ball && p.cross.t >= g.lastHitT);
      const c = rp && rp.cross;
      const Wout = rp && Math.max(outerWindow(rp, null), outerWindow(rp, null, ballSpeed(rp.cross.ball)));
      if (c && g.time < c.t + Wout + LAG_ALLOW * g.timeScale &&
        Math.abs(c.x - c.px) <= rp.ch.reach + 0.5 && c.z <= rp.ch.maxZ) {
        if (!v.hold || v.hold.t !== c.t) v.hold = { t: c.t, ball: CT.cloneBall(c.ball), acc: (g.time - c.t) * VIEW_SLOW };
        else v.hold.acc += wallDt * g.timeScale * VIEW_SLOW;
        target = flown(v.hold);
      } else v.hold = null;
      // a guest shot catching up from the racket
      const w = g.warp;
      if (w && w.t === g.lastHitT && !v.hold) {
        const gdt = wallDt * g.timeScale;
        w.acc += gdt * VIEW_WARP;
        w.behind -= gdt * (VIEW_WARP - 1);
        if (w.behind > 0) target = flown(w);
        else {
          // caught up: back to the real ball, which moves at normal speed
          g.warp = null;
          if (v.step) v.step = { x: v.step.x / VIEW_WARP, y: v.step.y / VIEW_WARP, z: v.step.z / VIEW_WARP, dt: v.step.dt };
        }
      } else if (w && w.t !== g.lastHitT) g.warp = null;
      // did the target jump, beyond carrying on as it was going?
      let jumped = false;
      if (v.last && v.step) {
        const k = wallDt / v.step.dt;
        const ex = { x: v.last.x + v.step.x * k, y: v.last.y + v.step.y * k, z: v.last.z + v.step.z * k };
        // keep drawing it carrying on as it was, and glide from there
        if (Math.hypot(target.x - ex.x, target.y - ex.y, target.z - ex.z) > 0.15) {
          v.o = { x: v.o.x + ex.x - target.x, y: v.o.y + ex.y - target.y, z: v.o.z + ex.z - target.z };
          jumped = true;
        }
      }
      v.step = v.last && !jumped ? { x: target.x - v.last.x, y: target.y - v.last.y, z: target.z - v.last.z, dt: wallDt } : null;
      const f = Math.exp(-wallDt / VIEW_GLIDE);
      v.o = { x: v.o.x * f, y: v.o.y * f, z: v.o.z * f };
    } else {
      v.hold = null; v.step = null; v.o = { x: 0, y: 0, z: 0 };
    }
    v.last = { ...target };
    v.pos = { x: target.x + v.o.x, y: target.y + v.o.y, z: target.z + v.o.z };
  }

  // Where a drawn ball { ball, acc } is after `acc` seconds of flight: whole
  // steps move the ball on for good, and the rest is stepped on a copy, so
  // it glides rather than ticking forward a step at a time.
  function flown(d) {
    while (d.acc >= PHYS.DT) { CT.stepBall(d.ball, PHYS.DT); d.acc -= PHYS.DT; }
    if (d.acc <= 0) return d.ball.pos;
    const c = CT.cloneBall(d.ball);
    CT.stepBall(c, d.acc);
    return c.pos;
  }

  // The ball to draw: the real one, or where it is drawn online (g.view).
  function viewBall(g) {
    return g.view ? { ...g.ball, pos: { ...g.view.pos } } : g.ball;
  }

  // Data the HUD needs about the human's incoming ball.
  function incomingInfo(g, side) {
    const p = g.players[side];
    if (!incomingTo(g, p)) return null;
    const c = predictCross(g, p, 3);
    return c ? { t: c.t, x: c.x, y: c.y, z: c.z, reach: Math.abs(c.x - p.x) <= p.ch.reach && c.z <= p.ch.maxZ } : null;
  }

  // Where the ball on its way to `side` will bounce, for the landing mark.
  // A serve shows it from the moment it's struck, so the returner can read
  // it before the bounce (the ring only comes once it has bounced). Like a
  // rally ball, a serve heading into the net shows none. info is
  // incomingInfo(g, side), passed in when the caller already has it.
  function landingFor(g, side, info = incomingInfo(g, side)) {
    const b = g.ball;
    if (!g.predLand || b.bounces > 0) return null;
    if (!b.isServe) return info ? g.predLand : null;
    if (!swingable(g, g.players[side])) return null;
    const c = CT.cloneBall(b);
    for (let t = 0; t < 3; t += PHYS.DT) {
      const ev = CT.stepBall(c, PHYS.DT);
      if (ev === 'net') return null;
      if (ev === 'bounce') break;
    }
    return g.predLand;
  }

  // ---------------- online ----------------
  const FAR = 100;    // m (or m/s): more than a ball or a player ever does
  const LONG = 1e7;   // s: longer than any match
  // The numbers a snapshot carries for each player, and the range each keeps
  // to on the guest's phone (their swingWing and moving go too).
  const SNAP_PLAYER = {
    x: [-FAR, FAR], y: [-FAR, FAR], tx: [-FAR, FAR], ty: [-FAR, FAR], stamina: [0, 100], cap: [0, 100], run: [0, LONG], streak: [0, 999],
    swing: [-1, 2], v: [0, FAR], dirX: [-1, 1], dirY: [-1, 1], reactUntil: [0, LONG], jumpAt: [-1, LONG],
    lungeFrom: [0, LONG], lungeUntil: [-1, LONG], recoverUntil: [-1, LONG], lungeQ: [0, 1], lungeSide: [-1, 1], lungeX: [-FAR, FAR], lungeV: [0, FAR],
  };

  // Everything the guest needs to draw the match, sent ~20 times a second.
  function snapshot(g) {
    return {
      time: g.time, phase: g.phase, server: g.server, serveBox: g.serveBox, serveWait: g.serveWait,
      peakT: g.peakT, lastHitT: g.lastHitT, match: g.match, ballWait: g.ballWait || 0,
      ball: CT.cloneBall(g.ball), predLand: g.predLand || null,
      players: g.players.map((p) => { const o = { swingWing: p.swingWing, moving: p.moving }; for (const k in SNAP_PLAYER) o[k] = p[k]; return o; }),
    };
  }

  // ---- what the guest takes from the host ----
  // The host's phone is someone else's, and in a quick match a stranger's,
  // so nothing it sends is used as it came. Each message is made again here
  // out of only the fields and words the engine itself can send, with every
  // number kept in range: a doctored one can't put code, or any words of the
  // sender's own, on the guest's phone. So a new field or word in a snapshot
  // or an event has to be added here too, or it never reaches the guest
  // (tests/online.test.js plays matches through these to check).
  const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : null);
  const oneOf = (v, list, other) => (list.includes(v) ? v : other);
  const isSide = (v) => v === 0 || v === 1;
  const flat = (p) => {
    const x = num(p && p.x, -FAR, FAR), y = num(p && p.y, -FAR, FAR);
    return x === null || y === null ? null : { x, y };
  };
  const solid = (p) => {
    const at = flat(p), z = num(p && p.z, -FAR, FAR);
    return !at || z === null ? null : { x: at.x, y: at.y, z };
  };
  const cleanBox = (b) => (b && isSide(b.side) && (b.sign === 1 || b.sign === -1) ? { side: b.side, sign: b.sign } : null);
  // one for each player
  const two = (a, f) => [0, 1].map((i) => f(Array.isArray(a) ? a[i] : undefined));

  const PHASES = ['preServe', 'toss', 'rally', 'fault', 'pointOver', 'matchOver'];
  // a snapshot, or null if it isn't one
  function cleanSnapshot(s) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.players) || !s.ball || !validMatch(s.match)) return null;
    const m = s.match, b = s.ball, pos = solid(b.pos), vel = solid(b.vel), time = num(s.time, 0, LONG), lastHitT = num(s.lastHitT, -1, LONG);
    if (!pos || !vel || time === null || lastHitT === null || !isSide(s.server) || !PHASES.includes(s.phase)) return null;
    return {
      time, phase: s.phase, server: s.server, serveBox: cleanBox(s.serveBox), serveWait: num(s.serveWait, 0, LONG) || 0,
      peakT: num(s.peakT, 0, LONG), lastHitT, ballWait: num(s.ballWait, 0, 1) || 0, predLand: flat(s.predLand),
      // (validMatch has been through all of it but these last three)
      match: { format: CT.matchFormat(m), sets: m.sets || [0, 0], setLog: m.setLog || [], games: m.games, points: m.points, tiebreak: m.tiebreak,
        tbFirstServer: m.tbFirstServer, server: m.server, over: m.over, firstServe: m.firstServe === true, winner: isSide(m.winner) ? m.winner : -1, log: [] },
      ball: { pos, vel, spin: num(b.spin, -FAR, FAR) || 0, side: num(b.side, -FAR, FAR) || 0, active: b.active === true, inFlight: b.inFlight === true,
        bounces: num(b.bounces, 0, 9999) || 0, lastHitter: isSide(b.lastHitter) ? b.lastHitter : -1, isServe: b.isServe === true, netted: b.netted === true },
      players: two(s.players, (q) => {
        const o = { swingWing: oneOf(q && q.swingWing, ['fh', 'bh', 'oh', 'serve'], 'fh'), moving: !!q && q.moving === true };
        // (a number that isn't one is left out: the guest keeps what it had)
        for (const k in SNAP_PLAYER) { const v = num(q && q[k], ...SNAP_PLAYER[k]); if (v !== null) o[k] = v; }
        return o;
      }),
    };
  }

  // The host's events, by type: each gives the event's data, or null if it
  // makes no sense. The words are all the ones the engine uses.
  const EVENTS = {
    serveReady: (d) => (isSide(d.server) ? { server: d.server, first: d.first === true } : null),
    toss: (d) => (isSide(d.side) ? { side: d.side } : null),
    parked: (d) => (isSide(d.side) ? { side: d.side } : null),
    matchOver: (d) => (isSide(d.winner) ? { winner: d.winner } : null),
    bounce: flat,
    thud: (d) => { const at = flat(d); return at && { ...at, z: num(d.z, -FAR, FAR) || 0, what: oneOf(d.what, ['wall'], 'car'), speed: num(d.speed, 0, FAR) || 0 }; },
    net: (d) => Object.assign({ kmh: num(d.kmh, 0, 400) || 0 }, solid(d)),
    fault: (d) => ({ text: oneOf(d.text, ['Net', 'Serve clock'], 'Fault') }),
    whiff: (d) => (isSide(d.side) ? { side: d.side,
      reason: oneOf(d.reason, ['Too early, wait for the top of the toss', 'Too early', 'Too late', 'Out of reach', 'Nothing to hit', 'Re-toss'], 'Missed') } : null),
    lineCall: (d) => {
      const at = flat(d), v = flat({ x: d.vx, y: d.vy }), m = num(d.m, -FAR, FAR);
      return at && v && m !== null ? { m, x: at.x, y: at.y, vx: v.x, vy: v.y, box: cleanBox(d.box) } : null;
    },
    hit: (d) => (isSide(d.side) ? Object.assign({
      side: d.side, kind: oneOf(d.kind, ['serve', 'overhead', 'powerVolley', 'volley', 'power', 'jump'], 'ground'), wing: oneOf(d.wing, ['bh'], 'fh'),
      kmh: num(d.kmh, 0, 400) || 0, spin: oneOf(d.spin, ['Lob', 'Topspin', 'Slice'], 'Flat'), curve: oneOf(d.curve, ['curls right', 'curls left'], ''),
      errMs: num(d.errMs, -2000, 2000) || 0, note: oneOf(d.note, ['Jammed', 'Stretched', 'On the run', 'At your feet'], ''),
      perfect: d.perfect === true, overhit: d.overhit === true, stretched: d.stretched === true, wide: d.wide === true, gassed: d.gassed === true, vsNet: d.vsNet === true, unreachable: d.unreachable === true,
    }, solid(d)) : null),
    point: (d) => (isSide(d.winner) ? {
      winner: d.winner, text: oneOf(d.text, ['Ace', 'Winner', 'Out', 'Net', 'Double fault'], 'Point'), detail: oneOf(d.detail, ['Net', 'Fault', 'Serve clock']),
      result: oneOf(d.result, ['game', 'set', 'match'], 'point'), server: d.server === 1 ? 1 : 0, shots: num(d.shots, 0, 9999) || 0, tiebreak: d.tiebreak === true,
      games: two(d.games, (v) => num(v, 0, 7) || 0), points: two(d.points, (v) => num(v, 0, 999) || 0),
      format: oneOf(d.format, CT.MATCH_FORMATS), setLog: validSets(d.setLog) ? d.setLog : undefined,
      matchPoint: two(d.matchPoint, (v) => v === true), lineM: num(d.lineM, -FAR, FAR), parked: two(d.parked, (v) => v === true), run: two(d.run, (v) => num(v, 0, LONG) || 0),
    } : null),
  };
  const cleanEvent = (type, d) => (own(EVENTS, type) && d && typeof d === 'object' ? EVENTS[type](d) : null);

  // The host's start message: who plays whom and how fast.
  const cleanStart = (m) => ({
    p0: cleanChar(m.p0), p1: cleanChar(m.p1), timeScale: num(m.timeScale, 0.5, 1.5) || 1, serveClock: num(m.serveClock, 5, 120), firstServer: m.firstServer === 1 ? 1 : 0,
  });
  // the character the other phone says it plays
  const cleanChar = (id) => (own(CT.CHARACTERS, id) ? id : 'philosopher');

  function applySnapshot(g, sent) {
    const s = cleanSnapshot(sent);
    if (!s) return;
    // While the guest's own shot is on its way to the host, snapshots still
    // show the ball before it: keep the predicted ball (and the swing) until
    // one includes the shot or the point moves on.
    const pr = g.predicted;
    if (pr && s.lastHitT === pr.lastHitT && s.phase === pr.phase && g.wall - pr.wall < PREDICT_HOLD) {
      g.match = s.match; g.serveWait = s.serveWait;
      s.players.forEach((q, i) => {
        const p = g.players[i], { swing, swingWing } = p;
        Object.assign(p, q);
        if (i === g.ball.lastHitter) { p.swing = swing; p.swingWing = swingWing; }
      });
      return;
    }
    g.predicted = null;
    g.ballWait = s.ballWait || 0;
    const fresh = s.lastHitT !== g.lastHitT || s.phase !== g.phase;
    g.time = s.time; g.phase = s.phase; g.server = s.server; g.serveBox = s.serveBox; g.serveWait = s.serveWait;
    g.peakT = s.peakT; g.lastHitT = s.lastHitT; g.match = s.match;
    g.ball = s.ball; g.predLand = s.predLand;
    s.players.forEach((q, i) => Object.assign(g.players[i], q));
    if (fresh) for (const p of g.players) { p.cross = null; p.prevRel = null; p.pending = null; }
  }

  // On the guest: how early (-) or late (+) a swipe is right now, judged
  // against the ball on this screen. null = nothing to swing at.
  function swipeTiming(g, side) {
    const p = g.players[side], b = g.ball;
    if (g.phase === 'toss' && g.server === side) {
      const peak = g.peakT !== null ? g.peakT : g.time + Math.max(0, b.vel.z) / PHYS.G;
      return { err: g.time - peak };
    }
    if (!swingable(g, p)) return null;
    if (p.cross && p.cross.t >= g.lastHitT) return { err: g.time - p.cross.t };
    const c = predictCross(g, p, 3);
    if (!c) return { whiff: 'Nothing to hit' };
    return { err: -c.t };
  }

  // The menu's levels: ball speed (game time per real second; swipes are
  // timed in game time, so a slower level looks and times just like Pro,
  // only with more time to react) and how the CPU plays. err scales its
  // timing errors, react is how long it takes to read a
  // shot (s), cover is how far it shades towards the angle, attack is how often
  // it goes for a winner off an easy ball, smart is how much it thinks
  // (patterns, learning your game, touch shots, the score). Tuned with `npm run sim` so a
  // loose player beats Chill, an average one usually beats Club, and Pro
  // takes sharp timing.
  // Chill and Club differ from Pro in how well the CPU plays; the game's
  // clock is full speed at Club and 90% at Chill (Rahul, 2026-12-17: it was
  // 75% / 88%, and Club's CPU also hit at 86% pace, 88% depth).
  CT.CPU_LEVELS = {
    chill: { timeScale: 0.9, err: 1.24, errFast: 0.75, react: 0.36, cover: 0.1, speed: 0.8, pace: 1, depth: 1, attack: 0, smart: 0.15 },
    club: { timeScale: 1, err: 1.0, errFast: 0.51, react: 0.26, cover: 0.2, speed: 0.9, pace: 1, depth: 1, attack: 0.25, smart: 0.55 },
    pro: { timeScale: 1, err: 0.88, errFast: 0.46, react: 0.14, cover: 0.38, speed: 1, pace: 1, depth: 1, attack: 0.5, smart: 1 },
  };
  CT.levelOpts = (level) => {
    const L = CT.CPU_LEVELS[level];
    return { timeScale: L.timeScale, cpuErr: L.err, cpuErrFast: L.errFast, cpuReact: L.react, cpuCover: L.cover, cpuSpeed: L.speed,
      cpuPace: L.pace, cpuDepth: L.depth, cpuAttack: L.attack, cpuSmart: L.smart };
  };

  // How far into a jumping shot p is, in game seconds since contact
  // (0..air is in the air, then landing and recovering until air +
  // recover), or -1 when not jumping.
  CT.AIM_FULL = AIM_FULL;
  CT.predictCross = predictCross;
  CT.JUMP = { air: JUMP_AIR, recover: JUMP_RECOVER };
  CT.jumpPhase = (g, p) => (jumping(g, p) ? g.time - p.jumpAt : -1);
  // Could p jump into this ball if they meet it at `pos` (with the swipe
  // already made, if there is one)? For the 3D players' legs to get ready.
  const JUMP_SWIPE = { pace: 1, spinDir: 1, lob: false };
  CT.mayJump = (g, p, wing, pos, input) => jumpable(g, p, wing, pos, input || JUMP_SWIPE);
  CT.snapshot = snapshot;
  CT.applySnapshot = applySnapshot;
  CT.cleanEvent = cleanEvent;
  CT.cleanStart = cleanStart;
  CT.cleanChar = cleanChar;
  CT.swipeTiming = swipeTiming;
  CT.predictSwipe = predictSwipe;
  CT.viewBall = viewBall;
  CT.cancelPrediction = cancelPrediction;
  CT.createGame = createGame;
  CT._cpuHit = cpuHit;   // for tests
  CT._applyShot = applyShot;
  CT._computeShot = computeShot;
  CT._netCover = netCover;
  CT._cpuRecover = cpuRecover;
  CT._cpuPlan = cpuPlan;
  CT.updateGame = update;
  CT.saveGameState = saveState;
  // Stop a game where it is (the tutorial's practice point): nothing more is served or played.
  CT.stopGame = (g) => { g.phase = 'matchOver'; };
  CT.validSave = validSave;
  CT.requestMove = requestMove;
  // ---- for the drawing only (js/render.js, render3d.js, rig3d.js) ----
  // A lunge as it's drawn. In the game they stop where they met the ball and
  // are held there (LUNGE_REC) before they can run again. On screen nobody
  // freezes: the back foot comes through and lands one more step on, the
  // same way, the body slowing to a stop over it (Rahul, 2026-12-29: "One
  // more step in the same direction after the shot would signify that you
  // are recovering"), and that step is made up again as they run home.
  // LUNGE_STEP: how far that step carries them, m (+ [1] * q); STEP_T: at least this long,
  // s; HOME_T: made up again over this long.
  const LUNGE_STEP = [0.8, 0.3], STEP_T = 0.42, HOME_T = 0.55;
  // Where p is in it: a 0..1 from setting off to the ball, s 0..1 through
  // the step after it, h 0..1 back again; q its length (0..1), side the way
  // it goes (+1 / -1 in x), x where they meet the ball, off how far on from
  // there they're drawn (m), v how fast that's changing. null: no lunge.
  const drawnLunge = new WeakMap();
  function lungePose(g, p) {
    p = p.real || p;
    if (!(p.lungeQ > 0) || !(p.recoverUntil > 0) || !(p.lungeFrom <= g.time)) return null;
    const hit = p.lungeUntil - 0.05, T = Math.max(STEP_T, p.recoverUntil - hit), t = g.time - hit;
    if (t >= T + HOME_T) return null;
    let L = drawnLunge.get(p);
    if (!L) drawnLunge.set(p, L = {});
    L.id = p.lungeFrom; L.q = p.lungeQ; L.side = p.lungeSide; L.x = p.lungeX; L.dur = hit - p.lungeFrom; L.t = t; L.T = T;
    L.a = clamp((g.time - p.lungeFrom) / Math.max(0.02, L.dur), 0, 1);
    L.s = clamp(t / T, 0, 1);
    L.h = clamp((t - T) / HOME_T, 0, 1);
    L.D = LUNGE_STEP[0] + LUNGE_STEP[1] * L.q;
    const on = L.D * (1 - (1 - L.s) * (1 - L.s)), back = 1 - L.h * L.h * (3 - 2 * L.h);
    L.off = p.lungeSide * on * back;
    L.v = p.lungeSide * (t <= 0 ? 0 : t < T ? 2 * L.D * (1 - L.s) / T : -L.D * 6 * L.h * (1 - L.h) / HOME_T);
    return L;
  }
  CT.lungePose = lungePose;
  // p as they're drawn: a stand-in with its own place and speed while that
  // step has them somewhere else (p itself the rest of the time). What was
  // left of one lunge's step as the next begins fades out quickly.
  const shown = new WeakMap(), LEFT_T = 0.2;
  CT.shownPlayer = (g, p) => {
    const L = lungePose(g, p);
    let o = shown.get(p);
    if (!L && !(o && o.left)) return p;
    if (!o) { o = Object.create(p); o.real = p; o.left = 0; o.leftAt = 0; o.id = null; o.off = 0; shown.set(p, o); }
    const id = L ? L.id : null;
    if (id !== o.id) {
      // (not across a new point: they're put somewhere else)
      o.left = L && o.id !== null && g.time - o.at < 0.1 ? o.off : 0; o.leftAt = g.time; o.id = id;
    }
    const f = o.left ? clamp(1 - (g.time - o.leftAt) / LEFT_T, 0, 1) : 0;
    if (f === 0) o.left = 0;
    o.off = (L ? L.off : 0) + o.left * f; o.at = g.time;
    const vx = (p.moving ? p.v * p.dirX : 0) + (L ? L.v : 0) - (f > 0 ? o.left / LEFT_T : 0), vy = p.moving ? p.v * p.dirY : 0, v = Math.hypot(vx, vy);
    o.x = p.x + o.off; o.v = v; o.moving = v > 0.05;
    o.dirX = v > 0.05 ? vx / v : p.dirX; o.dirY = v > 0.05 ? vy / v : p.dirY;
    return o;
  };
  // Where p (as drawn) will be t seconds from now if nothing changes: held,
  // lunging, or running on to where they're heading, as in updatePlayers.
  // The racket is made ready for the ball from there.
  CT.spotIn = (g, p, t, out) => {
    p = p.real || p;
    out.x = p.x; out.y = p.y;
    let left = t;
    if (g.time < p.lungeUntil) {
      const to = p.lungeX - p.x;
      out.x += Math.sign(to) * Math.min(Math.abs(to), p.lungeV * t);
      return out;   // (its step on comes after the ball)
    }
    const L = lungePose(g, p);
    if (L) { const h = clamp((L.t + t - L.T) / HOME_T, 0, 1); out.x += p.lungeSide * L.D * (1 - h * h * (3 - 2 * h)); }
    const held = Math.max(p.recoverUntil || 0, p.gassedUntil || 0, p.reactUntil || 0) - g.time;
    if (held > 0) left -= held;
    const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy);
    if (!(left > 0) || !(d > 0.02) || jumping(g, p)) return out;
    const ux = dx / d, uy = dy / d, sp = Math.max(0.1, moveSpeed(p) * backF(uy, p.fwd));
    let v0 = p.moving && held <= 0 ? Math.min(sp, p.v) : 0;
    if (ux * p.dirX + uy * p.dirY < 0.3) v0 *= 0.3;
    const up = Math.min(left, (sp - v0) / ACCEL), run = Math.min(d, v0 * up + ACCEL * up * up / 2 + sp * (left - up));
    out.x += ux * run; out.y += uy * run;
    return out;
  };
  CT.requestToss = requestToss;
  CT.requestSwipe = requestSwipe;
  CT.incomingInfo = incomingInfo;
  CT.swingLead = swingLead;
  CT.landingFor = landingFor;
  CT.fwdOf = fwdOf;
  CT.viewAim = viewAim;
  CT.setAutoMove = (g, side, on) => { g.autoMove[side] = !!on; };
})();
