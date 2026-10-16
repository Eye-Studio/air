import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result } = await loadRayTransport('glass');
const entry = name => builder.functionRange(result.files[name], 'glassMain').text;
const aggregateLoad = /\b(?:let|var)\s+\w+(?:\s*:\s*[^=;]+)?\s*=\s*glassStageRecords\[[^\]]+\](?:\.base(?:\.legs)?)?\s*;/;

test('glass consumers read eligibility and leg count without materializing the base array', () => {
  for (const file of ['glass-expand.wgsl', 'glass-lighting.wgsl']) {
    const body = entry(file);
    assert.doesNotMatch(body, /let base =|var base|GlassStagePixel/);
    assert.doesNotMatch(body, aggregateLoad);
    const guard = 'if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }';
    const count = 'let legCount = u32(glassStageRecords[recordIndex].base.legCount);';
    const capacity = 'if (recordIndex >= arrayLength(&glassStageRecords)) { return; }';
    assert.ok(body.indexOf('u32(pixel.x) >= dims.x') >= 0);
    assert.ok(body.indexOf('u32(pixel.x) >= dims.x') < body.indexOf(capacity));
    assert.ok(body.indexOf(capacity) >= 0 && body.indexOf(capacity) < body.indexOf(guard));
    assert.ok(body.indexOf(guard) >= 0 && body.indexOf(guard) < body.indexOf(count));
    assert.match(body, /legIndex < legCount/);
    assert.doesNotMatch(body, /\.base\.[^;\n]*(?<![=!<>])=(?!=)/);
  }
  assert.doesNotMatch(entry('glass-lighting.wgsl'), /\.base\.legs\[/);
  assert.match(entry('glass-expand.wgsl'), /continuationExpandSparse\(recordIndex, legIndex, glassStageRecords\[recordIndex\]\.base\.legs\[legIndex\], legIndex == 0u\)/);
});

test('aggregate-load guard rejects renamed record, base and leg-array temporaries', () => {
  for (const load of ['let r = glassStageRecords[recordIndex];',
    'let renamed: GlassStagePixel = glassStageRecords[recordIndex].base;',
    'var legs = glassStageRecords[recordIndex].base.legs;']) assert.match(load, aggregateLoad);
  assert.doesNotMatch('let leg = glassStageRecords[recordIndex].base.legs[legIndex];', aggregateLoad);
});
