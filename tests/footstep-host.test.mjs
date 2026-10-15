import test from 'node:test';
import assert from 'node:assert/strict';
import { createProceduralAudioHost } from '../env/browser/procedural-audio.mjs';

function fixture() {
  let context;
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {} });
  const node = () => ({ connect() {}, disconnect() { this.disconnected = true; } });
  class Context {
    state = 'running'; sampleRate = 48000; currentTime = 0; destination = {}; listener = {};
    buffers = []; sources = [];
    constructor() { context = this; }
    createGain() { return { ...node(), gain: param() }; }
    createBiquadFilter() { return { ...node(), frequency: param() }; }
    createPanner() { return { ...node(), setPosition() {} }; }
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      const buffer = { length, sampleRate, getChannelData: () => data };
      this.buffers.push(buffer); return buffer;
    }
    createBufferSource() {
      const source = { ...node(), stops: [], start(time) { this.started = time; }, stop(time) { this.stops.push(time); } };
      this.sources.push(source); return source;
    }
    async close() { this.state = 'closed'; }
  }
  const host = createProceduralAudioHost({ AudioContext: Context, eventTarget: null });
  return { host, context: () => context,
    steps: () => context.sources.filter(source => source.buffer === context.buffers[1]) };
}
const moving = { pressurePa: 101325, grounded: true, speedMps: 10 / 3.6 };

test('run and sprint cadence is bounded and uses cached boot PCM, not loop noise', async () => {
  for (const [speedMps, min, max] of [[10 / 3.6, 22, 23], [16 / 3.6, 26, 27]]) {
    const f = fixture(); await f.host.unlock();
    assert.equal(f.context().buffers.length, 2);
    assert.equal(f.context().buffers[1].length, 11520);
    for (let i = 0; i < 1200; i++) {
      f.context().currentTime += 1 / 120;
      f.host.update({ ...moving, speedMps, dt: 1 / 120 });
    }
    assert.ok(f.steps().length >= min && f.steps().length <= max, String(f.steps().length));
    assert.ok(f.steps().every(source => Math.abs(source.stops[0] - source.started - 0.25) < 1e-9));
    await f.host.unlock();
    assert.equal(f.context().buffers.length, 2, 'no per-step sample allocation');
    assert.ok(f.steps().filter(source => !source.disconnected).length <= 8);
    f.host.dispose(); f.host.dispose();
    assert.ok(f.steps().every(source => source.disconnected));
  }
});

test('lagged frames do not replay a burst of missed footfalls', async () => {
  const f = fixture(); await f.host.unlock();
  f.host.update({ ...moving, dt: 5, speedMps: 100 });
  assert.equal(f.steps().length, 1);
  f.host.update({ ...moving, dt: 0.001, speedMps: 100 });
  assert.equal(f.steps().length, 1);
  f.host.dispose();
});

test('airborne, stopped and vacuum-without-contact states reset cadence', async () => {
  for (const reset of [{ grounded: false }, { speedMps: 0 }, { pressurePa: 0 }]) {
    const f = fixture(); await f.host.unlock();
    f.host.update({ ...moving, dt: 0.3 });
    assert.equal(f.steps().length, 0);
    f.host.update({ ...moving, dt: 1, ...reset });
    assert.equal(f.steps().length, 0);
    f.host.update({ ...moving, dt: 0.2 });
    assert.equal(f.steps().length, 0, 'no stored partial stride across reset');
    f.host.dispose();
  }
});
