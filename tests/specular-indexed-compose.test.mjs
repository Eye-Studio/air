import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result } = await loadRayTransport('specular');
const source = result.files['specular-compose.wgsl'];
const fn = (text, name) => builder.functionRange(text, name).text;

test('indexed composition preserves both complete value functions', () => {
  const reflection = fn(source, 'specularStageReflectionColorStored')
    .replace('specularStageReflectionColorStored(recordIndex: u32)', 'specularStageReflectionColor(pixel: SpecularContinuationPixel)')
    .replaceAll('specularStageRecords[recordIndex].parent.', 'parent.')
    .replace('let base = specularStageRecords[recordIndex].base;', 'let base = pixel.base;\n  let parent = pixel.parent;')
    .replace('        color += weight * parent.leaves[rayIndex * 2u + terminal].weight * parent.leaves[rayIndex * 2u + terminal].color;',
      '        let leaf = parent.leaves[rayIndex * 2u + terminal];\n        color += weight * leaf.weight * leaf.color;');
  assert.equal(reflection, fn(result.helpersWGSL, 'specularStageReflectionColor'));
  const mix = fn(source, 'specularStageMixStored')
    .replace('specularStageMixStored(recordIndex: u32)', 'specularStageMix(pixel: SpecularContinuationPixel)')
    .replace('let base = specularStageRecords[recordIndex].base;', 'let base = pixel.base;')
    .replace('specularStageReflectionColorStored(recordIndex)', 'specularStageReflectionColor(pixel)');
  assert.equal(mix, fn(result.helpersWGSL, 'specularStageMix'));
});

test('only read-only compose selects indexed helpers with tile-local bounds', () => {
  assert.match(source, /var<storage, read> specularStageRecords/);
  assert.match(fn(source, 'specularMain'), /specularStageMixStored\(recordIndex\)/);
  assert.doesNotMatch(fn(source, 'specularStageReflectionColorStored'), /let parent =|let leaf =|pixel\./);
  for (const name of ['prepare', 'expand', 'lighting']) {
    assert.doesNotMatch(result.files[`specular-${name}.wgsl`], /fn specularStageMixStored/);
  }
  assert.equal(result.manifest.bytesPerPixel, 1024);
  const tiled = builder.createTiledSpecularTransport(result).files['specular-compose.wgsl'];
  const main = fn(tiled, 'specularMain');
  assert.match(main, /let recordIndex = glassTileRecordIndex\(gid\)/);
  assert.ok(main.indexOf('recordIndex >= arrayLength') < main.indexOf('specularStageMixStored(recordIndex)'));
});
