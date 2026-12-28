// Camera swing body tracking, in a worker of its own (module worker, started
// by camswing.js), so the game never waits for it. Each message is one
// camera picture; the answer is where the body's points are in it.
//   in:  { t: 'init', base }                    the game's address
//        { t: 'frame', bmp, ts, shot }          a picture (ImageBitmap, handed over)
//   out: { t: 'ready', gpu } | { t: 'err' }
//        { t: 'pose', lm, shot, ms }            lm: [x, y, visibility] x 33, or null
let model = null;

async function init(base) {
  const vision = await import(base + 'vendor/mediapipe/vision_bundle.mjs');
  // (the ES module build of the runtime: a module worker can't importScripts)
  const files = await vision.FilesetResolver.forVisionTasks(base + 'vendor/mediapipe/wasm', true);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: base + 'models/pose/pose_landmarker_lite.task', delegate },
    runningMode: 'VIDEO', numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    ...(delegate === 'GPU' && typeof OffscreenCanvas !== 'undefined' ? { canvas: new OffscreenCanvas(1, 1) } : {}),
  });
  try { model = await vision.PoseLandmarker.createFromOptions(files, opts('GPU')); return true; }
  catch (e) { model = await vision.PoseLandmarker.createFromOptions(files, opts('CPU')); return false; }
}

self.onmessage = async (e) => {
  const m = e.data;
  if (m.t === 'init') {
    try { const gpu = await init(m.base); self.postMessage({ t: 'ready', gpu }); }
    catch (err) { self.postMessage({ t: 'err', why: String(err && err.message || err) }); }
    return;
  }
  if (m.t !== 'frame') return;
  let lm = null, ms = 0;
  if (model) {
    const t0 = performance.now();
    try {
      const res = model.detectForVideo(m.bmp, m.ts);
      const L = res && res.landmarks && res.landmarks[0];
      if (L) lm = L.map((p) => [p.x, p.y, p.visibility]);
    } catch (err) { /* a bad picture: nothing seen */ }
    ms = performance.now() - t0;
  }
  if (m.bmp && m.bmp.close) m.bmp.close();
  self.postMessage({ t: 'pose', lm, shot: m.shot, ms });
};
