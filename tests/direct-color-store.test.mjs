import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result: graph } = await loadRayTransport('direct');
const lighting = builder.functionRange(graph.files['direct-lighting.wgsl'], 'directMain').text;

test('direct lighting stores only colors, preserving primary and secondary geometry', () => {
  assert.doesNotMatch(lighting, /directStageRecords\[recordIndex\]\s*=/);
  assert.match(lighting, /\.parent\.leaves\[leafIndex\]\.color = directLightLeaf\(leaf, waterMode\);/);
  assert.match(lighting, /base\.modeSky > 0\.5 \|\| directStageRecords\[recordIndex\]\.base\.modeRing > 0\.5/);
  assert.match(lighting, /select\(1u, u32\(directStageRecords\[recordIndex\]\.parent\.rayCount\) \* 2u, waterMode\)/);
  assert.match(lighting, /leafIndex < leafCount/);
});

test('production lighting and reference share the same leaf shader and bounds', () => {
  const reference = builder.functionRange(graph.helpersWGSL, 'directStageLight').text;
  assert.match(reference, /select\(1u, u32\(parent\.rayCount\) \* 2u, waterMode\)/);
  assert.match(reference, /directLightLeaf\(parent\.leaves\[leafIndex\], waterMode\)/);
  const compose = builder.functionRange(graph.helpersWGSL, 'directStageCompose').text;
  assert.match(compose, /rayIndex < u32\(parent\.rayCount\)/);
  assert.match(compose, /terminal < 2u/);
  assert.match(compose, /pixel\.parent\.leaves\[0\]\.color/);
  assert.equal(graph.manifest.stageOrder.join(','), 'prepare,lighting,compose');
  const tiled = builder.createTiledDirectTransport(graph);
  assert.equal(tiled.manifest.bytesPerPixel, graph.manifest.bytesPerPixel);
  assert.match(tiled.files['direct-lighting.wgsl'], /let recordIndex = glassTileRecordIndex\(gid\);/);
});
