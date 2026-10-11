import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const context = vm.createContext({ window: {}, Float32Array });
for (const path of ['engine/water/wave-model.js', 'engine/water/gpu-packet.js', 'shaders/webgpu/ray-water.js']) {
  vm.runInContext(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), context);
}
const api = context.window.EngineWaterGpuPacket;
const model = context.window.EngineWaterWaveModel;

test('bounded water phases preserve all non-phase header words and disabled packets', () => {
  for (const time of [0, 12.5, 1000, 86400, 1e9, -1234]) {
    const packet = Float32Array.from({ length: 32 }, (_, i) => i / 10);
    packet[0] = packet[1] = 1;
    const before = Float32Array.from(packet);
    assert.equal(api.writeTemporalPhases(packet, time), packet);
    assert.equal(packet[0], 2);
    for (let i = 1; i < 32; i++) {
      if ([15, 19, 23, 27].includes(i)) {
        const band = model.BANDS[(i - 15) / 4];
        assert.equal(packet[i], Math.fround(model.bandOmega(band) * time % (2 * Math.PI)));
        assert.ok(Math.abs(packet[i]) <= Math.fround(2 * Math.PI));
      } else assert.equal(packet[i], before[i]);
    }
  }
  const disabled = api.packDisabled();
  const before = Float32Array.from(disabled);
  api.writeTemporalPhases(disabled, 86400);
  assert.deepEqual(disabled, before);
});

test('invalid temporal inputs reject instead of uploading NaN or infinity', () => {
  for (const time of [NaN, Infinity, '1000']) {
    assert.throws(() => api.writeTemporalPhases(api.packDisabled(), time));
  }
  assert.throws(() => api.writeTemporalPhases(new Float32Array(8), 0));
});

test('production upload writes phases and generated WGSL consumes all four bounded slots', () => {
  const source = context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL();
  for (let band = 0; band < 4; band++) assert.ok(source.includes(`waterWaveTemporalPhase(${band}u, omega)`));
  assert.ok(source.includes('waterSurface[15u + 4u * band]'));
  assert.ok(source.includes('return omega * uTime();'));
  const upload = readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8');
  assert.match(upload, /writeTemporalPhases\(waterPacket, frame\.time\)/);
});
