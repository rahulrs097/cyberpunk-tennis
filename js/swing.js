// A real swing (a phone racquet's motion sensors, a camera watching you)
// as a shot, the way CT.Input.swipeToInput makes one of a swipe, so the
// game plays it just like a swipe. Shared by every way of swinging; each
// one measures the swing its own way and hands the result to main.js's
// CT.realSwing(input, late).
(function () {
  const CT = (window.CT = window.CT || {});
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const SLICE = -0.3;   // spin below this is a slice (the racquet coming down)

  // s: { pace 0..1, over 0..1 (swung too hard: long), spin -1..1 (slice ..
  // topspin: how steeply the racquet moves down or up, as a sine), aim
  // (radians off straight, + = right, as the ball should go), lob,
  // depth 0..1 (optional: by default from pace and lift) }.
  function toInput(s) {
    const pace = clamp(+s.pace || 0, 0, 1), spin = clamp(+s.spin || 0, -1, 1);
    const aim = clamp(+s.aim || 0, -Math.PI / 2, Math.PI / 2);
    const spinDir = spin < SLICE ? -1 : 1;
    const lob = !!s.lob;
    const depth = lob ? 1 : s.depth !== undefined ? clamp(+s.depth, 0, 1) : clamp(0.45 + 0.55 * pace + 0.3 * Math.max(0, spin), 0, 1);
    // (a slice's aim is mirrored, as a swipe's is: see swipeToInput; a
    // smash and a serve take smash.aim, which isn't)
    return { aim: spinDir < 0 ? -aim : aim, pace, over: clamp(+s.over || 0, 0, 1), spinDir, curve: 0, depth, lob, smash: { aim } };
  }

  CT.Swing = { SLICE, toInput };
})();
