import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { compactDrySpecular, DRY_COMPACT_REFLECTION } from '../native/tools/compact-dry-specular.mjs';
const h = await loadRayTransport('specular');
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
  lineLighting: true, globalSupportStep: false, dryWaterSource: true };
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const base = h.manifest.buildSpecularTransportWGSL(ray, params);
const before = JSON.stringify(base);
const build = (graph = base, options = params) => compactDrySpecular(graph, { params: options, builder: h.builder });
const copy = value => JSON.parse(JSON.stringify(value));
const result = build();
const fn = (source, name) => h.builder.functionRange(source, name).text;

test('native dry compact256 derives aligned dependent layouts and leaves Hit/leaf fields intact', () => {
  assert.equal(JSON.stringify(base), before);
  const layouts = result.manifest.layouts;
  assert.equal(result.manifest.bytesPerPixel, 256);
  assert.equal(result.manifest.dryCompactBase, true);
  assert.equal(layouts.SpecularStageBase.stride, 64);
  assert.equal(layouts.SpecularContinuationPixel.stride, 896);
  assert.equal(layouts.SpecularCompactPixel.stride, 256);
  assert.deepEqual(copy(layouts.SpecularStageBase.members.map(({ name, type, offset }) => ({ name, type, offset }))), [
    { name: 'applyReflection', type: 'f32', offset: 0 },
    { name: 'reflectionFade', type: 'f32', offset: 4 },
    { name: 'mixFactor', type: 'f32', offset: 8 },
    { name: 'useShaded', type: 'f32', offset: 12 },
    { name: 'reflOrigin', type: 'vec3f', offset: 16 },
    { name: 'reflDir', type: 'vec3f', offset: 32 },
    { name: 'baseColor', type: 'vec3f', offset: 48 },
  ]);
  assert.equal(layouts.SpecularCompactPixel.members.find(field => field.name === 'base').offset, 16);
  assert.equal(layouts.SpecularCompactPixel.members.find(field => field.name === 'leaf').offset, 80);
  for (const name of ['Hit', 'SpecularContinuationLeaf', 'SpecularContinuationParent']) {
    assert.deepEqual(copy(layouts[name]), copy(base.manifest.layouts[name]));
  }
  for (const example of result.manifest.memoryExamples) {
    assert.equal(example.bytes, example.width * example.height * 256);
    assert.equal(example.MiB, example.bytes / 1048576);
  }
  assert.deepEqual(copy(result.manifest.stageOrder), copy(base.manifest.stageOrder));
});

test('only three stored Prepare fields and certified identity Compose are removed; all other function bodies exact', () => {
  for (const [file, source] of Object.entries(base.files)) {
    const transformed = result.files[file];
    for (const name of [...source.matchAll(/\bfn (\w+)\s*\(/g)].map(match => match[1])) {
      let expected = fn(source, name);
      if (name === 'specularStagePrepare') {
        expected = expected.replace('  record.camPos = camPos;\n', '')
          .replace('  record.rd = rd;\n', '').replace('  record.primaryHit = hit;\n', '');
      } else if (name === 'specularCompactReflectionColor') expected = DRY_COMPACT_REFLECTION;
      assert.equal(fn(transformed, name), expected, `${file}/${name}`);
    }
  }
});

test('dry compact probe rejects wrong source capabilities, drifted metadata and hidden consumers', () => {
  for (const options of [{ ...params, worldGeometry: true }, { ...params, primaryWater: true },
    { ...params, dryWaterSource: false }, { ...params, maxSpheres: 64 }]) assert.throws(() => build(base, options));
  assert.throws(() => build(result));
  for (const mutate of [
    graph => { graph.manifest.shadowQueries = {}; },
    graph => { graph.manifest.apertureSampleABI = {}; },
    graph => { graph.manifest.layouts.SpecularStageBase.members[4].offset = 20; },
    graph => { graph.manifest.layouts.SpecularStageBase.members[4].type = 'vec4f'; },
    graph => { graph.files['specular-compose.wgsl'] += '\nfn hidden(p:SpecularCompactPixel)->vec3f{return p.base.camPos;}'; },
    graph => { graph.files['specular-lighting.wgsl'] += '\nfn alias(p:SpecularStageBase)->vec3f{return p.rd;}'; },
    graph => { graph.files['specular-prepare.wgsl'] = graph.files['specular-prepare.wgsl'].replace(
      '  record.baseColor = baseColor;', '  record.baseColor = baseColor;\n  let leaf = record;\n  let hidden = leaf.rd;'); },
    graph => { graph.files['specular-lighting.wgsl'] += '\nfn disguised(leaf:SpecularStageBase)->vec3f{return leaf.rd;}'; },
    graph => { graph.files['specular-compose.wgsl'] = graph.files['specular-compose.wgsl'].replace(
      'fn waterContains(p: vec3f) -> bool { return false; }', 'fn waterContains(p: vec3f) -> bool { return true; }'); },
    graph => { graph.files['specular-prepare.wgsl'] = graph.files['specular-prepare.wgsl'].replace(
      'record.camPos = camPos;', 'record.camPos = camPos + vec3f(1.0);'); },
  ]) {
    const changed = copy(base); mutate(changed); assert.throws(() => build(changed));
  }
});
