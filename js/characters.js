// The two characters: their stats and colours.
(function () {
  const CT = (window.CT = window.CT || {});

  const CHARACTERS = {
    octopus: {
      id: 'octopus',
      name: 'Octopus',
      blurb: 'Lives deep behind the baseline. Long tentacles, a flat backhand, and stamina for days.',
      height: 1.98,
      speed: 5.8,          // top running speed, m/s
      reach: 2.1,          // lateral reach from the body
      react: 0,            // added to the level's reaction time (s) when auto-moving
      overheadZ: 2.45,     // balls above this are smashed
      maxZ: 3.25,          // highest ball he can touch
      jump: 'bh',          // the wing he jumps into a high ball on (game.js JUMP_Z): early and flat
      pace: { fh: 34, bh: 35 },      // speed caps, m/s
      paceMin: 24,                   // slowest rally ball: Octopus keeps it low and flat
      missTilt: 0.75,      // share of a mistimed swing's height error: he hits flat, so less of it goes up or down
      spin: { fh: 0.42, bh: 0.34 },  // spin caps
      serve: 58,
      window: { fh: 0.075, bh: 0.10 }, // timing windows, seconds of real time
      drain: 0.5,          // stamina per metre run
      capDrain: 0.03,      // hard-cap loss per metre run
      home: 14.4,          // rally depth (distance from the net): 2.5 m behind the baseline
      returnDepth: 15.2,
      returnX: 3.3,        // from the centre: this deep, a wide serve has swung well past the sideline (halfway between its line and a T serve's)
      // How the CPU plays him: steady pressure. Deep, heavy, safe balls with
      // big margins, worked into your weaker wing until something breaks, and
      // very few unforced errors. Rarely goes for broke, but anyone who comes in
      // gets passed: hard and wide, or low at the feet while they're still on
      // the way in (feet: how often). He times a pass like any other shot,
      // but goes for it: it only has to survive half his usual error (passGuard),
      // so it stays wide and fast instead of drifting back to the middle.
      // Rallies backhand to backhand from deep ('cage'). At full stretch he
      // floats it back high and deep, and rarely nets it (wall: how loose his timing is
      // then, wallShort: how often it drops short; each [up to Club, at Pro]).
      // A counter-puncher, so he reads where you're going best (read).
      // Takes the ball late and likes his backhand.
      tactics: {
        pace: [0.6, 0.8], safe: 0.75, slice: 0.08, weakWing: 0.35, openCourt: 0.4,
        approach: 0.4, approachMin: 1.5, dropIn: 0.15, serveVolley: 0, lob: 0.04, fhPref: -0.05, late: 0.05,
        drop: 0.03, dropFrom: 11.5, angle: 0.08, pass: 1, passGuard: 0.5, feet: 0.6, read: 0.8, early: 0, serveWide: 0.25, cross: 0.85,
        patterns: ['cage', 'cage', 'pressure', 'sideToSide'], attack: 0.6, jumpGo: 0.85, err: 1.26, wall: [1.52, 1.33], wallShort: [0.3, 0.1], finish: 1,
      },
      colors: { main: '#8f5bff', glow: '#28f0d6', dark: '#2a1257', accent: '#ff3fa4' },
    },
    philosopher: {
      id: 'philosopher',
      name: 'Philosopher',
      blurb: 'Heavy topspin forehand, one-handed backhand, and quick hands at the net. Thinks before every point.',
      height: 1.93,
      speed: 5.4,
      reach: 1.8,
      react: -0.03,        // quick hands at the net
      dropVolley: true,    // a short backspin volley dies just past the net
      overheadZ: 2.35,
      maxZ: 3.1,
      jump: 'fh',          // he leaps into his forehand
      pace: { fh: 38, bh: 32 },
      paceMin: 19,
      missTilt: 1,         // all of it: he brushes up steeply for his topspin
      spin: { fh: 0.85, bh: 0.65 },
      spinHold: { fh: 0.45, bh: 0.2 },   // share of it left at full pace: the forehand stays heavy and kicks up
      serve: 56,
      window: { fh: 0.10, bh: 0.065 },
      drain: 0.6,
      capDrain: 0.036,
      home: 12.9,          // 1 m behind the baseline
      returnDepth: 13.5,
      returnX: 2.5,
      // How the CPU plays him: aggressive and creative. Heavy forehands into
      // the weaker wing ('heavy'; he runs around his backhand), then in behind
      // one that has the other player stretched or pinned deep (sneak). Goes
      // for winners early, serves and volleys, and puts volleys and smashes
      // away (finish: how often he goes for it). Drop shots when they'd have far
      // to run, only from inside the court (dropFrom: m from the net): he
      // steps in to take a ball there for one (stepIn). Short angles, hitting behind you,
      // and a 'mix' of slices, flat drives and heavy topspin. Takes the ball
      // early to rush you (early). More winners, and more errors.
      tactics: {
        pace: [0.55, 0.9], safe: 0.85, slice: 0.12, weakWing: 0.3, openCourt: 0.6,
        approach: 0.45, approachMin: 0, dropIn: 0.35, serveVolley: 0.3, lob: 0.15, fhPref: 0.08, late: 0,
        drop: 0.5, dropFrom: 10.5, stepIn: true, angle: 0.45, pass: 0, feet: 0, read: 0, early: 0.3, serveWide: 0.5, cross: 0.75,
        patterns: ['heavy', 'heavy', 'mix', 'behind'], attack: 1.4, jumpGo: 0.85, err: 1.24, wall: null, finish: 0.85,
      },
      colors: { main: '#ece6ff', glow: '#ffc23d', dark: '#3a2f63', accent: '#3fd2ff' },
    },
  };

  CT.CHARACTERS = CHARACTERS;

  // js/people2d.js draws them (it's a module, so it comes in just after the
  // plain scripts: until then a court or a card shows without its player)
  CT.drawPlayer2d = (ctx, r, g, p, pose, under) => { if (under) under(); };
  CT.drawCard2d = CT.drawPortrait = () => {};
  CT.people2d = new Promise((ready) => { CT.people2dReady = ready; });
})();
