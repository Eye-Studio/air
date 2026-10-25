import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, result: graph, tileWGSL } = await loadRayTransport('glossy');
const tiled = builder.createTiledGlossyTransport(graph);
const normalize = text => text.replace(/\r/g, '').replace(/\s+/g, ' ').trim();
const main = shader => builder.functionRange(shader, 'glossyMain').text;
const compose = main(graph.files['glossy-compose.wgsl']);
const expectedTail = `
  let staged = textureLoad(fxTemp, pixel);
  var color = staged.rgb;
  let atmosphereDist = glossyStageRecords[recordIndex].atmosphereDist;
  if (glossyStageRecords[recordIndex].isGlossy > 0.5) {
    if (glossyStageRecords[recordIndex].base.applyReflection < 0.5) {
      color = glossyStageRecords[recordIndex].base.baseColor;
    } else {
      color = glossyStageMix(glossyStageRecords[recordIndex]);
    }
  } else if (glossyStageRecords[recordIndex].usePassThrough > 0.5) {
    color = glossyStageRecords[recordIndex].base.baseColor;
  }
  textureStore(fxScratch, pixel, vec4f(color, atmosphereDist));
}`;

function assertComposeGate(entry) {
  const start = entry.indexOf('  let staged = textureLoad(fxTemp, pixel);');
  assert.ok(start >= 0, 'staged fallback must be loaded');
  assert.equal(normalize(entry.slice(start)), normalize(expectedTail));
  assert.doesNotMatch(entry.slice(0, start), /=\s*glossyStageRecords\[recordIndex\]\s*;/,
    'no eager whole-record load before the eligibility gate');
  assert.equal((entry.match(/glossyStageMix\(/g) || []).length, 1);
  const guard = entry.indexOf('base.applyReflection < 0.5');
  assert.ok(guard >= 0 && guard < entry.indexOf('glossyStageMix('));
}

test('generated compose gates the whole-record mix and preserves every output path', () => {
  assertComposeGate(compose);
  assertComposeGate(main(tiled.files['glossy-compose.wgsl']));
  assert.match(compose, /if \(recordIndex >= arrayLength\(&glossyStageRecords\)\) \{ return; \}/);
  assert.ok(compose.indexOf('arrayLength(&glossyStageRecords)')
    < compose.indexOf('glossyStageRecords[recordIndex].atmosphereDist'));
});

test('source contract rejects inverse-threshold policy and eager record loads', () => {
  assert.throws(() => assertComposeGate(compose.replace('base.applyReflection < 0.5',
    'base.applyReflection > 0.5')), assert.AssertionError);
  assert.throws(() => assertComposeGate(compose.replace('  let staged =',
    '  let eager = glossyStageRecords[recordIndex];\n  let staged =')), assert.AssertionError);
  assert.throws(() => assertComposeGate(compose.replace('base.applyReflection < 0.5',
    'base.applyReflection <= 0.5')), assert.AssertionError);
});

test('threshold boundary and NaN retain the original helper policy', () => {
  const mix = builder.functionRange(graph.helpersWGSL, 'glossyStageMix').text;
  assert.equal(normalize(mix), normalize(`
    fn glossyStageMix(pixel: GlossyContinuationPixel) -> vec3f {
      let base = pixel.base;
      if (base.applyReflection < 0.5) { return base.baseColor; }
      let reflColor = attenuatePrimaryWater(base.camPos, base.primaryHit, glossyStageBlurColor(pixel));
      return mix(base.baseColor, reflColor, base.mixFactor * 0.9 * base.reflectionFade);
    }`));
  assert.match(compose, /if \(glossyStageRecords\[recordIndex\]\.base\.applyReflection < 0\.5\)/);
  // Host comparison examples document the pinned predicate, not WGSL execution.
  for (const [value, bypass] of [[0, true], [0.499, true], [0.5, false],
    [1, false], [-Infinity, true], [Infinity, false], [NaN, false]]) {
    assert.equal(value < 0.5, bypass);
  }
  for (const value of [0.5, NaN]) assert.notEqual(value < 0.5, !(value > 0.5));
});

test('glossy scratch ABI stays fixed across split trace/expansion stages', () => {
  assert.equal(graph.manifest.bytesPerPixel, 5344);
  assert.equal(graph.manifest.layouts.GlossyContinuationPixel.stride, 5344);
  assert.equal(tiled.manifest.bytesPerPixel, 5344);
  assert.equal(JSON.stringify(tiled.manifest.layouts), JSON.stringify(graph.manifest.layouts));
  assert.equal(JSON.stringify(graph.manifest.stageOrder), JSON.stringify(['prepare', 'center', 'rays', 'expand', 'lighting', 'compose']));
  assert.equal(JSON.stringify(graph.manifest.dispatchWorkgroupsZ),
    JSON.stringify({ prepare: 1, center: 1, rays: 5, expand: 6, lighting: 12, compose: 1 }));
  for (const [name, shader] of Object.entries(graph.files)) {
    const access = name === 'glossy-compose.wgsl' ? 'read' : 'read_write';
    assert.ok(shader.includes(`@group(2) @binding(0) var<storage, ${access}> glossyStageRecords: array<GlossyContinuationPixel>;`));
    assert.match(shader, /samples: array<GlossyContinuationSample, 6>/);
    assert.match(shader, /leaves: array<GlossyContinuationLeaf, 4>/);
  }
});

test('all tiled stages retain local scratch indexing and global pro pixel mapping', () => {
  for (const [name, shader] of Object.entries(tiled.files)) {
    const entry = main(shader);
    assert.match(entry, /let pixel = glassTilePixel\(gid\);/);
    assert.match(entry, /let recordIndex = glassTileRecordIndex\(gid\);/);
    assert.match(entry, /if \(u32\(pixel.x\) >= dims.x \|\| u32\(pixel.y\) >= dims.y\) \{ return; \}/);
    assert.match(entry, /if \(recordIndex >= arrayLength\(&glossyStageRecords\)\) \{ return; \}/);
    assert.equal(shader, tileWGSL
      + graph.files[name].replace('let pixel = proPixelCoord(gid);', 'let pixel = glassTilePixel(gid);')
        .replace('let recordIndex = u32(pixel.y) * dims.x + u32(pixel.x);',
          'let recordIndex = glassTileRecordIndex(gid);'));
    assert.match(shader, /return proPixelCoord\(vec3u\(gid.xy \+ glassTile.origin, 0u\)\);/);
    assert.match(shader, /return gid.y \* glassTile.extent.x \+ gid.x;/);
    assert.match(shader, /gid.x >= glassTile.extent.x \|\| gid.y >= glassTile.extent.y/);
  }
  assert.equal(JSON.stringify(tiled.manifest.tileABI), JSON.stringify({
    group: 2, binding: 1, type: 'uniform', bytes: 16, dynamicOffset: true,
    fields: ['localOriginX', 'localOriginY', 'width', 'height'], defaultExtent: [128, 128],
  }));
});
