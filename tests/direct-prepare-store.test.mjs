import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result: graph } = await loadRayTransport('direct');
const entry = shader => builder.functionRange(shader, 'directMain').text;
const prepare = entry(graph.files['direct-prepare.wgsl']);

test('prepare always resets base and writes only consumed descendant ownership', () => {
  const suffix = prepare.slice(prepare.indexOf('  let prepared ='));
  const expected = `  let prepared = directStagePrepare(camPos, rd, hit);
  directStageRecords[recordIndex].base = prepared.base;
  if (prepared.base.modeWater > 0.5) {
    // Naga 24 HLSL cannot lower aggregate stores containing arrays of structs.
    directStageRecords[recordIndex].parent.exiting = prepared.parent.exiting;
    directStageRecords[recordIndex].parent.fresnel = prepared.parent.fresnel;
    directStageRecords[recordIndex].parent.rayCount = prepared.parent.rayCount;
    directStageRecords[recordIndex].parent.leaves[0] = prepared.parent.leaves[0];
    directStageRecords[recordIndex].parent.leaves[1] = prepared.parent.leaves[1];
    directStageRecords[recordIndex].parent.leaves[2] = prepared.parent.leaves[2];
    directStageRecords[recordIndex].parent.leaves[3] = prepared.parent.leaves[3];
  } else if (prepared.base.modeOrdinary > 0.5) {
    // Lighting evaluates rayCount even in select's unused water operand.
    directStageRecords[recordIndex].parent.rayCount = prepared.parent.rayCount;
    directStageRecords[recordIndex].parent.leaves[0] = prepared.parent.leaves[0];
  }
}`;
  assert.equal(suffix.replace(/\r/g, ''), expected);
  assert.equal(/directStageRecords\[recordIndex\]\s*=/.test(prepare), false);
  assert.equal(/directStageRecords\[recordIndex\]\.parent\s*=/.test(prepare), false);
});

test('consumers retain mode guards and ordinary leaf-count selection', () => {
  const lighting = entry(graph.files['direct-lighting.wgsl']);
  const compose = entry(graph.files['direct-compose.wgsl']);
  const guard = lighting.indexOf('base.modeSky > 0.5 || directStageRecords[recordIndex].base.modeRing > 0.5');
  const parentRead = lighting.indexOf('parent.rayCount');
  assert.ok(guard >= 0, 'sky/ring early-return guard must exist');
  assert.ok(parentRead >= 0, 'parent read must exist');
  assert.ok(guard < parentRead, 'early-return guard must precede parent reads');
  assert.match(lighting, /select\(1u, u32\(directStageRecords\[recordIndex\]\.parent\.rayCount\) \* 2u, waterMode\)/);
  assert.match(compose, /if \(directStageRecords\[recordIndex\]\.base\.modeWater > 0\.5\)/);
  assert.match(compose, /if \(directStageRecords\[recordIndex\]\.base\.modeOrdinary > 0\.5\)/);
});

test('tiled prepare retains capacity guards, record layout and pass ordering', () => {
  const tiled = builder.createTiledDirectTransport(graph);
  assert.equal(graph.manifest.bytesPerPixel, 816);
  assert.equal(tiled.manifest.bytesPerPixel, 816);
  assert.match(entry(tiled.files['direct-prepare.wgsl']), /recordIndex >= arrayLength\(&directStageRecords\)/);
  assert.match(entry(tiled.files['direct-prepare.wgsl']), /parent\.rayCount = prepared\.parent\.rayCount/);
  assert.equal(graph.manifest.stageOrder.join(','), 'prepare,lighting,compose');
});
