import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(read('rhi/webgpu-uniforms.js'), { window });
const { packStochasticSampleTick, nextStochasticSampleTick, writeWebGPUUniforms } = window.EngineWebGPUUniforms;
const max = 0xffffff;

test('tick reserves zero, wraps without zero, and stays exactly representable in f32', () => {
  assert.equal(packStochasticSampleTick(undefined), 0);
  assert.equal(nextStochasticSampleTick(0), 1);
  assert.equal(nextStochasticSampleTick(max - 1), max);
  assert.equal(nextStochasticSampleTick(max), 1);
  for (const tick of [0, 1, 2, max - 1, max]) assert.equal(Math.fround(packStochasticSampleTick(tick)), tick);
  for (const tick of [-1, 0.5, max + 1, NaN, Infinity, '1']) {
    assert.throws(() => packStochasticSampleTick(tick), /stochasticSampleTick/);
  }
});

function pack(frame, view = {}, stochasticSampleTick) {
  const xyz = { x: 0, y: 0, z: 0 };
  const uniformData = new Float32Array(128);
  let writes = 0;
  writeWebGPUUniforms({
    device: { queue: { writeBuffer() { writes++; } } }, buffer: {}, uniformData,
    stochasticSampleTick,
    frame: { time: 12.5, sunDir: xyz, playerLightPos: xyz, playerLightColor: { r: 1, g: 1, b: 1 },
      lightColor: { r: 1, g: 1, b: 1 }, atmosphereColor: { r: 1, g: 1, b: 1 }, ...frame },
    view: { resolutionWidth: 640, resolutionHeight: 400, camPos: xyz, bodyCenter: xyz, ...view },
    viewCameraBasis: () => ({ forward: xyz, right: xyz, up: xyz }), terrainTileUniform: [0, 0, 0, 0],
  });
  assert.equal(writes, 1);
  return uniformData;
}

test('word 123 packs with/without previous camera and preserves every other word', () => {
  for (const prevMotion of [undefined, { up: { x: 3, y: 4, z: 5 }, valid: 1 }]) {
    const baseline = pack({ prevMotion });
    assert.equal(baseline[123], 0);
    for (const tick of [1, max]) {
      const words = pack({ prevMotion, stochasticSampleTick: tick });
      assert.equal(words[123], tick);
      words[123] = 0;
      assert.deepEqual(words, baseline);
    }
  }
  assert.throws(() => pack({ stochasticSampleTick: max + 1 }), /stochasticSampleTick/);
});

test('actual browser beginFrame tick block advances only real frames, independent of time/history', () => {
  const source = read('rhi/webgpu.js');
  const block = source.match(/if \(!frame.skipSceneRender\) stochasticSampleTick = nextStochasticSampleTick\(stochasticSampleTick\);\s*frame.stochasticSampleTick = stochasticSampleTick;/)?.[0];
  assert.ok(block);
  assert.equal(source.split(block).length, 2);
  assert.match(source, /let stochasticSampleTick = 0;/);
  const begin = source.indexOf('beginFrame(nextFrame)');
  assert.ok(source.indexOf(block) > begin);
  assert.ok(source.indexOf(block) < source.indexOf('targets.beginFrame(frame)', begin));
  const advance = new Function('nextStochasticSampleTick', 'stochasticSampleTick', 'frame', `${block}\nreturn stochasticSampleTick;`);
  let serial = 0;
  for (const [skipSceneRender, expected] of [[true, 0], [false, 1], [true, 1], [false, 2], [false, 3]]) {
    const frame = { skipSceneRender, time: 12.5, frameAlpha: 1, resetMotionBlur: true, stochasticSampleTick: 999 };
    serial = advance(nextStochasticSampleTick, serial, frame);
    assert.equal(serial, expected);
    assert.equal(frame.time, 12.5);
    for (const eyeOffsetX of [0, 320]) {
      assert.equal(pack(frame, { eyeOffsetX })[123], expected);
    }
  }
  assert.equal(advance(nextStochasticSampleTick, max, { skipSceneRender: false }), 1);
});

test('drawView upload overrides absent/default/stale ticks after compare packet replacement and restoration', () => {
  const source = read('rhi/webgpu.js');
  const start=source.indexOf('      drawView(view,');assert.ok(start>=0);
  const drawView = source.slice(start);
  const upload = drawView.match(/writeWebGPUUniforms\(\{[\s\S]*?\}\);/)?.[0];
  assert.ok(upload);
  assert.match(upload, /\bstochasticSampleTick,/);
  const invoke = new Function('writeWebGPUUniforms', 'frame', 'stochasticSampleTick', 'view',
    'device', 'viewCameraBasis', 'uniformData', 'uniformBuffers', 'viewSlot', 'sceneTextures', 'lineLightGeometry', upload);
  const host = { time: 12.5 };
  const packet = { ...host };
  const serial = 73;
  packet.stochasticSampleTick = serial;
  const observed = [];
  const writer = options => observed.push(pack(options.frame, options.view, options.stochasticSampleTick)[123]);
  const uploadPacket = frame => invoke(writer, frame, serial, {}, {}, () => {}, new Float32Array(128), [{}], 0,
    { terrainTileUniform: [0, 0, 0, 0] },true);
  uploadPacket(packet);
  Object.assign(packet, { ...host, stochasticSampleTick: 0 });
  uploadPacket(packet);
  delete packet.stochasticSampleTick;
  Object.assign(packet, host);
  uploadPacket(packet);
  uploadPacket({ ...host, stochasticSampleTick: 999 });
  assert.deepEqual(observed, [serial, serial, serial, serial]);
  assert.equal(packet.time, 12.5);
  assert.equal(pack({ stochasticSampleTick: 999 }, {}, 0)[123], 0, 'explicit zero override is preserved');
  assert.throws(() => pack({}, {}, max + 1), /stochasticSampleTick/);
});

test('native source contract: renderer owns one bounded real-frame serial before snapshot', () => {
  const uniforms = read('native/src/gfx/uniforms.rs');
  const renderer = read('native/src/gfx/renderer.rs');
  const trace = read('native/src/gfx/pro_trace.rs');
  assert.match(uniforms, /pub stochastic_sample_tick: u32/);
  assert.match(uniforms, /stochastic_sample_tick: 0,/);
  assert.match(uniforms, /assert!\(frame.stochastic_sample_tick <= 0x00ff_ffff\)/);
  assert.match(uniforms, /abi::PREV_CAM_UP,[\s\S]*?vector\(up, frame.stochastic_sample_tick as f32\)[\s\S]*?vector\(p.cam_up, frame.stochastic_sample_tick as f32\)/);
  assert.match(renderer, /stochastic_sample_tick: 0,/);
  assert.match(renderer, /if draw_scene && ray_ready \{\s*\/\/[^\n]*\n\s*self.stochastic_sample_tick = if self.stochastic_sample_tick < 0x00ff_ffff \{\s*self.stochastic_sample_tick \+ 1\s*\} else \{\s*1\s*\};\s*self.frame_state.stochastic_sample_tick = self.stochastic_sample_tick;\s*self.frame_targets.begin_frame\(\);/);
  assert.equal((renderer.match(/self\.stochastic_sample_tick = /g) || []).length, 1);
  assert.ok(renderer.indexOf('self.frame_state.stochastic_sample_tick =') < renderer.indexOf('graph.trace.capture_view('));
  assert.match(trace, /write_uniforms\(&mut words, frame, view\)/);
  assert.doesNotMatch(trace, /stochastic_sample_tick\s*=/);
});
