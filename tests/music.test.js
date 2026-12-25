// The music plays from memory once its track is written there (js/music.js),
// and until then its notes are made live. Run on a pretend audio context.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SR = 1000;   // (a low rate keeps the pretend buffers small)

function setup() {
  const made = { notes: 0, tapes: [] };
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  class Ctx {
    constructor(length) { this.length = length; this.sampleRate = SR; this.currentTime = 0; this.state = 'running'; this.destination = this.node(); }
    node(more) { return { context: this, connect: (n) => n, gain: param(), frequency: param(), detune: param(), Q: param(), delayTime: param(), ...more }; }
    createGain() { return this.node(); }
    createBiquadFilter() { return this.node(); }
    createDelay() { return this.node(); }
    createOscillator() { return this.node({ start: () => { if (this === audio) made.notes++; }, stop() {} }); }
    createBufferSource() {
      const n = this.node({ start: (t, at) => { if (n.loop) made.tapes.push(Object.assign(n, { t, at })); else if (this === audio) made.notes++; }, stop: (t) => { n.end = t; } });
      return n;
    }
    createBuffer(_, length) { const d = new Float32Array(length); return { duration: length / SR, getChannelData: () => d }; }
    startRendering() { setImmediate(() => this.oncomplete({ renderedBuffer: this.createBuffer(1, this.length) })); }
  }
  let tick;
  const window = { OfflineAudioContext: class extends Ctx { constructor(ch, length) { super(length); } } };
  const audio = new Ctx(0);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/music.js'), 'utf8'), { window, setInterval: (f) => { tick = f; }, setTimeout: (f) => setImmediate(f), Math, Promise, Float32Array });
  // the clock runs on, with the music's timer
  const run = (secs) => { const n = made.notes; for (let i = 0; i < secs * 20; i++) { audio.currentTime += 0.05; tick(); } return made.notes - n; };
  const written = () => new Promise((go) => { let n = 0; const f = () => (++n > 3000 ? go() : setImmediate(f)); f(); });
  return { M: window.CT.Music, audio, made, run, written };
}

test('notes are made live until the track is in memory, then none are', async () => {
  const { M, audio, made, run, written } = setup();
  M.start(audio, audio.destination);
  M.setPlaying(true);
  assert.ok(run(2) > 20);
  assert.strictEqual(M.fromMemory(), false);
  await written();
  run(1);   // (the handover: both play for a moment)
  assert.strictEqual(M.fromMemory(), true);
  assert.strictEqual(run(60), 0);
  assert.strictEqual(made.tapes.length, 1);
  // it takes over at the place the live notes had got to
  assert.ok(Math.abs(made.tapes[0].at - (made.tapes[0].t - 0.05)) < 0.12, `at ${made.tapes[0].at}, t ${made.tapes[0].t}`);
});

test('the loop is as long as the track', async () => {
  const { M, audio, made, written } = setup();
  M.start(audio, audio.destination);
  await written();
  M.setPlaying(true);
  const n = made.tapes[0];
  assert.strictEqual(n.at, 0);
  assert.ok(Math.abs(n.loopEnd - n.loopStart - 416 * 60 / 140 / 4) < 0.002);
  assert.ok(Math.abs(n.loopEnd - n.buffer.duration) < 1e-9);
});

test('switched off, the music stops, and on again it goes on from there', async () => {
  const { M, audio, made, run, written } = setup();
  M.start(audio, audio.destination);
  await written();
  M.setPlaying(true);
  run(10);
  M.setOn(false);
  assert.strictEqual(M.fromMemory(), false);
  assert.ok(made.tapes[0].end >= audio.currentTime);
  assert.strictEqual(run(5), 0);
  M.setOn(true);
  assert.strictEqual(M.fromMemory(), true);
  assert.ok(Math.abs(made.tapes[1].at - 9.95) < 0.02, `at ${made.tapes[1].at}`);
  assert.strictEqual(run(5), 0);
});

test('a new match starts the track from its top, with nothing left of the last one', async () => {
  const { M, audio, made, run, written } = setup();
  M.start(audio, audio.destination);
  await written();
  M.setPlaying(true);
  run(10);
  M.setPlaying(false);
  run(0.5);
  M.setPlaying(true);
  assert.strictEqual(made.tapes.length, 2);
  assert.strictEqual(made.tapes[1].at, 0);
  assert.strictEqual(made.tapes[0].end, audio.currentTime);
});

test('another track mid-match is live at first, then from memory too', async () => {
  const { M, audio, made, run, written } = setup();
  M.start(audio, audio.destination);
  await written();
  M.setPlaying(true);
  run(3);
  M.setTrack('zen');
  assert.strictEqual(M.fromMemory(), false);
  assert.ok(run(3) > 5);
  await written();
  run(1);
  assert.strictEqual(M.fromMemory(), true);
  assert.strictEqual(run(60), 0);
  assert.strictEqual(made.tapes[1].buffer.duration > 80, true);
});
