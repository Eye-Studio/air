import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { parallelGlassExpandCandidate } from '../tools/glass-parallel-expand-candidate.mjs';

const root = process.env.AIR_SHADER_SOURCE_ROOT || fileURLToPath(new URL('../', import.meta.url));
const { loadRayTransport } = await import(pathToFileURL(resolve(root, 'tests/helpers/ray-transport.mjs')));
const { builder, result } = await loadRayTransport('glass');
const source = result.files['glass-expand.wgsl'].replace(
  'continuationExpandSparse(recordIndex, legIndex, glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u);',
  'glassStageRecords[recordIndex].parents[legIndex] = continuationExpandPrepared(glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u);');

test('parallel expansion changes only independent parent scheduling', () => {
  const candidate = parallelGlassExpandCandidate(source);
  assert.equal(candidate.code.replace(candidate.parallel, candidate.serial), source);
  assert.equal(candidate.workgroupsZ, 3);
  const main = builder.functionRange(candidate.code, 'glassMain').text;
  assert.ok(main.indexOf('base.isGlass') < main.indexOf('let legIndex = gid.z'));
  assert.ok(main.indexOf('legIndex >= 3u || legIndex >= legCount') < main.indexOf('continuationExpandPrepared('));
  assert.match(main, /parents\[legIndex\] = continuationExpandPrepared\(glassStageRecords\[recordIndex\]\.base\.legs\[legIndex\], legIndex == 0u\)/);
  for (const name of ['continuationExpand', 'continuationExpandPrepared']) {
    assert.equal(builder.functionRange(candidate.code, name).text, builder.functionRange(source, name).text);
  }
  assert.equal(result.manifest.bytesPerPixel, 3024);
});

test('parallel candidate rejects changed policy and already converted sources', () => {
  const candidate = parallelGlassExpandCandidate(source);
  assert.throws(() => parallelGlassExpandCandidate(candidate.code), /policy changed/);
  assert.throws(() => parallelGlassExpandCandidate(source.replace('legIndex == 0u', 'false')), /policy changed/);
  assert.throws(() => parallelGlassExpandCandidate(source.replace(/@workgroup_size\(8, 8(?:, 1)?\)/, '@workgroup_size(8, 8, 3)')), /shape changed/);
});
