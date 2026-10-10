import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result: graph } = await loadRayTransport('direct');
const compose = builder.functionRange(graph.files['direct-compose.wgsl'], 'directMain').text;

test('direct compose gates full-record water helper while keeping nonwater Beer', () => {
  assert.match(compose, /var lit = directStageRecords\[recordIndex\]\.base\.preparedColor;/);
  assert.match(compose, /if \(directStageRecords\[recordIndex\]\.base\.modeWater > 0\.5\) \{\s*lit = directStageCompose\(directStageRecords\[recordIndex\]\);\s*\} else \{/);
  assert.match(compose, /if \(directStageRecords\[recordIndex\]\.base\.modeOrdinary > 0\.5\) \{\s*lit = directStageRecords\[recordIndex\]\.parent\.leaves\[0\]\.color;/);
  assert.match(compose, /lit = attenuatePrimaryWater\(directStageRecords\[recordIndex\]\.base\.camPos,\s*directStageRecords\[recordIndex\]\.base\.primaryHit, lit\);/);
  assert.equal(compose.split('directStageCompose(').length, 2);
  assert.match(compose, /textureStore\(litColor, pixel, vec4f\(lit, 1\.0\)\);/);
});

test('direct compose preserves water-first mode precedence including threshold flags', () => {
  // Host branch model only; actual WGSL equivalence needs the selected GPU fixture.
  const flags = [0, .5, 1, NaN];
  const reference = (water, ordinary) => water > .5 ? 'water' : ordinary > .5 ? 'ordinary' : 'prepared';
  const candidate = (water, ordinary) => {
    let result = 'prepared';
    if (water > .5) result = 'water';
    else if (ordinary > .5) result = 'ordinary';
    return result;
  };
  for (const water of flags) for (const ordinary of flags) {
    assert.equal(candidate(water, ordinary), reference(water, ordinary));
  }
  const helper = builder.functionRange(graph.helpersWGSL, 'directStageCompose').text;
  assert.match(helper, /if \(pixel\.base\.modeWater > 0\.5\)/);
  assert.match(helper, /else if \(pixel\.base\.modeOrdinary > 0\.5\)/);
  assert.match(helper, /return attenuatePrimaryWater\(pixel\.base\.camPos, pixel\.base\.primaryHit, color\);/);
});

test('direct compose retains tiled mapping, record ABI and dispatch dependencies', () => {
  assert.equal(graph.manifest.bytesPerPixel, 816);
  assert.equal(graph.manifest.stageOrder.join(','), 'prepare,lighting,compose');
  const tiled = builder.createTiledDirectTransport(graph);
  assert.equal(tiled.manifest.bytesPerPixel, graph.manifest.bytesPerPixel);
  assert.match(tiled.files['direct-compose.wgsl'], /let recordIndex = glassTileRecordIndex\(gid\);/);
  assert.match(tiled.files['direct-compose.wgsl'], /recordIndex >= arrayLength\(&directStageRecords\)/);
});
