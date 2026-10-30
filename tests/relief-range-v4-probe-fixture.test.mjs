import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildReliefRangeV4ProbeFixture } from '../tools/relief-range-v4-probe-fixture.mjs';
import { buildReliefRangeProbeFixture } from '../tools/relief-range-probe-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { fileURLToPath } from 'node:url';

const fixture = await buildReliefRangeV4ProbeFixture();
test('v4 probe retains every packet, ray and canonical mixed-field function while explicitly admitting v4', async () => {
  const base = await buildReliefRangeProbeFixture();
  assert.deepEqual(fixture.supportedVersions, [3, 4]);
  assert.deepEqual(fixture.cases, base.cases); assert.deepEqual(fixture.scenarios, base.scenarios);
  const { builder } = await loadRayTransport('specular');
  for (const source of fixture.sources) {
    assert.equal(builder.functionRange(source, 'globalReliefField').text, builder.functionRange(base.sources[0], 'globalReliefField').text);
    assert.match(source, /if\(globalRelief\[0\]!=3.0&&globalRelief\[0\]!=4.0\)\{return;\}/);
  }
  assert.match(fixture.sources[1], /reliefRangeLoopField\(frame,coords,altitude,p\)/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('both v4 full probe modules validate with real Naga, not GPU containment acceptance', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  for (const source of fixture.sources) {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

const asset = new URL('../assets/world/terrain/copernicus-dem-30m/windows/Copernicus_DSM_COG_10_N55_00_E037_00_DEM/', import.meta.url);
test('real v4 fixture owns an exact257 actor crop and original513 camera without inventing source detail', {
  skip: !existsSync(new URL('1232-644-513.bin', asset)) ? 'Verified real DSM unavailable' : false,
}, async () => {
  const real = await buildReliefRangeV4ProbeFixture({ realAssetRoot: fileURLToPath(asset) });
  const scenario = real.scenarios.at(-1), packet = scenario.packet, d = packet[15];
  assert.equal(packet[0], 4); assert.equal(packet[d + 11], 257); assert.equal(packet[d + 15], 257);
  const camera = packet[d + 37], actorData = packet[d + 2], cameraData = packet[camera + 2];
  assert.equal(packet[camera + 11], 513); assert.equal(packet[camera + 15], 513);
  for (let y = 0; y < 257; y++) for (let x = 0; x < 257; x++) {
    assert.equal(packet[actorData + y * 257 + x], packet[cameraData + (y + 128) * 513 + x + 128]);
  }
  assert.match(scenario.source.recipe, /no resampling/);
  assert.equal(real.costScenarioIndex, -1);
});
