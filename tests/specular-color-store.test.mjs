import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result } = await loadRayTransport('specular');
const lighting = builder.functionRange(result.files['specular-lighting.wgsl'], 'specularMain').text;

test('specular lighting writes only consumed colors after active-reflection guards', () => {
  assert.doesNotMatch(lighting, /specularStageRecords\[recordIndex\]\s*=/);
  assert.match(lighting, /\.parent\.leaves\[leafIndex\]\.color = specularLightLeaf\(leaf, waterMode\);/);
  assert.match(lighting, /isSpecular < 0\.5 \|\| specularStageRecords\[recordIndex\]\.base\.applyReflection < 0\.5/);
  const guard = lighting.indexOf('isSpecular < 0.5');
  assert.ok(guard < lighting.indexOf('let waterMode'));
  assert.match(lighting, /select\(1u, u32\(specularStageRecords\[recordIndex\]\.parent\.rayCount\) \* 2u, waterMode\)/);
});

test('reference and storage producer retain identical bounds and full geometry ABI', () => {
  const light = builder.functionRange(result.helpersWGSL, 'specularStageLight').text;
  assert.match(light, /select\(1u, u32\(parent\.rayCount\) \* 2u, waterMode\)/);
  assert.match(light, /specularLightLeaf\(parent\.leaves\[leafIndex\], waterMode\)/);
  const expand = builder.functionRange(result.files['specular-expand.wgsl'], 'specularMain').text;
  assert.match(expand, /specularStageRecords\[recordIndex\] = specularStageExpand\(continuation\);/);
  assert.equal(result.manifest.bytesPerPixel, 1024);
  const tiled = builder.createTiledSpecularTransport(result);
  assert.equal(tiled.manifest.bytesPerPixel, result.manifest.bytesPerPixel);
  assert.match(tiled.files['specular-lighting.wgsl'], /let recordIndex = glassTileRecordIndex\(gid\);/);
});
