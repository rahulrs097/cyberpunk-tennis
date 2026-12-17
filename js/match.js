// Scoring for a match. Three formats:
// - 'tb':  a single tiebreak, first to 7 (win by 2). Online matches.
// - 'set': one set, with a first-to-7 (win by 2) tiebreak at 6-6.
// - 'bo3': best of three such sets.
// `games` and `points` are always the current set's; finished sets go in
// `setLog` as [games0, games1, tb0, tb1] (the tiebreak's points, or no tb).
(function () {
  const CT = (window.CT = window.CT || {});

  const FORMATS = ['tb', 'set', 'bo3'];
  const fmt = (m) => (FORMATS.includes(m.format) ? m.format : 'set');
  // sets needed to win the match
  const setsToWin = (m) => (fmt(m) === 'bo3' ? 2 : 1);

  function createMatch(firstServer, format) {
    const f = FORMATS.includes(format) ? format : 'set';
    return {
      format: f,
      sets: [0, 0],
      setLog: [],
      games: [0, 0],
      points: [0, 0],
      // a tiebreak match starts in its tiebreak
      tiebreak: f === 'tb',
      tbFirstServer: firstServer,
      server: firstServer,
      firstServe: true,
      over: false,
      winner: -1,
      log: [],
    };
  }

  function pointsPlayed(m) { return m.points[0] + m.points[1]; }

  // true when the next serve is from the deuce (right-hand) court
  function deuceSide(m) { return pointsPlayed(m) % 2 === 0; }

  function currentServer(m) {
    if (!m.tiebreak) return m.server;
    const n = pointsPlayed(m);
    const block = Math.floor((n + 1) / 2);
    return block % 2 === 0 ? m.tbFirstServer : 1 - m.tbFirstServer;
  }

  // `w` has won the set in progress. Returns 'set', or 'match' if that was
  // the match.
  function winSet(m, w) {
    if (!m.sets) m.sets = [0, 0];
    if (!m.setLog) m.setLog = [];
    m.setLog.push(m.tiebreak ? [m.games[0], m.games[1], m.points[0], m.points[1]] : m.games.slice());
    m.sets[w]++;
    if (m.sets[w] >= setsToWin(m)) { m.over = true; m.winner = w; return 'match'; }
    // the next set: whoever received first in the tiebreak serves first
    // (after a set won on serve, the other side serves, as after any game)
    if (m.tiebreak) m.server = 1 - m.tbFirstServer;
    m.games = [0, 0];
    m.points = [0, 0];
    m.tiebreak = false;
    return 'set';
  }

  // Award a point. Returns 'point' | 'game' | 'set' (a set won, the match
  // goes on) | 'match' (the match is over).
  function awardPoint(m, w) {
    const o = 1 - w;
    m.points[w]++;
    m.firstServe = true;
    if (m.tiebreak) {
      if (m.points[w] >= 7 && m.points[w] - m.points[o] >= 2) {
        m.games[w]++;
        m.log.push(m.points.slice());
        return winSet(m, w);
      }
      return 'point';
    }
    if (m.points[w] >= 4 && m.points[w] - m.points[o] >= 2) {
      m.games[w]++;
      m.points = [0, 0];
      m.server = 1 - m.server;
      const gw = m.games[w], go = m.games[o];
      if (gw >= 6 && gw - go >= 2) return winSet(m, w);
      if (gw === 6 && go === 6) { m.tiebreak = true; m.tbFirstServer = m.server; }
      return 'game';
    }
    return 'point';
  }

  // Would winning the next point win `side` the match? (a match point)
  function wouldWinMatch(m, side) {
    if (m.over) return false;
    return awardPoint(JSON.parse(JSON.stringify(m)), side) === 'match';
  }

  function pointLabel(m, side) {
    if (m.tiebreak) return String(m.points[side]);
    const a = m.points[side], b = m.points[1 - side];
    if (a >= 3 && b >= 3) {
      if (a === b) return '40';
      return a > b ? 'AD' : '40';
    }
    return ['0', '15', '30', '40'][a];
  }

  function callout(m) {
    if (m.tiebreak) return 'Tiebreak';
    const [a, b] = m.points;
    if (a >= 3 && b >= 3 && a === b) return 'Deuce';
    return '';
  }

  // Every set so far, `side`'s side first: [[ours, theirs, tbOurs, tbTheirs]...],
  // the one in progress last (unless the match is over).
  function setScores(m, side) {
    const o = 1 - side;
    const flip = (s) => (s.length > 2 ? [s[side], s[o], s[2 + side], s[2 + o]] : [s[side], s[o]]);
    const done = (m.setLog || []).map(flip);
    return m.over ? done : [...done, [m.games[side], m.games[o]]];
  }

  // The match score as text, `side` first: '7–5' for a tiebreak match (its
  // points), '6–4' or '7–6 (7–5)' for one set, '6–4 3–6 2–1' for best of 3.
  // Points in the game in progress aren't included.
  function scoreText(m, side) {
    const o = 1 - side;
    if (fmt(m) === 'tb') {
      const s = m.over ? m.setLog[m.setLog.length - 1] : null;
      return s ? s[2 + side] + '–' + s[2 + o] : m.points[side] + '–' + m.points[o];
    }
    return setScores(m, side).map((s) => s[0] + '–' + s[1] + (s.length > 2 ? ' (' + s[2] + '–' + s[3] + ')' : '')).join(' ');
  }

  CT.MATCH_FORMATS = FORMATS;
  CT.matchFormat = fmt;
  CT.createMatch = createMatch;
  CT.awardPoint = awardPoint;
  CT.wouldWinMatch = wouldWinMatch;
  CT.pointLabel = pointLabel;
  CT.deuceSide = deuceSide;
  CT.currentServer = currentServer;
  CT.matchCallout = callout;
  CT.setScores = setScores;
  CT.matchScoreText = scoreText;
})();
