import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {
  baselineSHA256,
  indexedMarkers,
  reconstructBaselineBuilderSource,
  expectedIndexedMain,
  replaceExact,
} from './helpers/glass-dry-indexed-history.mjs';

// Bounded candidate oracle, not GPU equivalence or cost acceptance. If the
// candidate is rejected, archive this test rather than promoting its contract.
const currentSource = readFileSync(new URL('../shaders/webgpu/ray-glass-transport-builder.js', import.meta.url), 'utf8');
const baselineSource = reconstructBaselineBuilderSource(currentSource);
// Reviewed against git show c2160be0:shaders/webgpu/ray-glass-transport-builder.js,
// with sparse a12143cba inverse in tests/helpers/glass-dry-indexed-history.mjs.
assert.equal(createHash('sha256').update(baselineSource).digest('hex'), baselineSHA256,
  'reconstructed baseline must be the pinned original builder, not a moving oracle');

const current = await loadRayTransport('glass');
const baseline = await loadRayTransport('glass');
const replacedBuilder = baseline.window.EngineGlassTransportBuilder;
vm.runInNewContext(baselineSource, { window: baseline.window }, { filename: 'glass-builder-c2160be0.js' });
const baselineBuilder = baseline.window.EngineGlassTransportBuilder;
assert.notEqual(baselineBuilder, replacedBuilder);
assert.notEqual(current.window, baseline.window);
const clone = value => JSON.parse(JSON.stringify(value));
const build = (loaded, params, options) => loaded.manifest.buildGlassTransportWGSL(loaded.ray, params, options);
const main = (builder, source) => builder.functionRange(source, 'glassMain').text;
const targetFiles = ['glass-expand.wgsl', 'glass-lighting.wgsl', 'glass-solar-lighting.wgsl'];

for (const pruneStageFunctions of [false, true]) {
  for (const primaryWater of [undefined, true, false]) {
    const label = `${primaryWater === false ? 'dry' : primaryWater ? 'wet' : 'default wet'}, prune=${pruneStageFunctions}`;
    test(`${label}: pinned graph ABI, depth, stage order and exact entry-only transform`, () => {
      const params = { maxSpheres: 32, pruneStageFunctions, primaryWater };
      const actual = build(current, params);
      const original = build(baseline, params);
      assert.deepEqual(clone(actual.manifest), clone(original.manifest), 'entire manifest/layout/binding contract');
      const stages = clone(current.manifest.getGlassTransportStages(params));
      assert.deepEqual(stages, clone(baseline.manifest.getGlassTransportStages(params)));
      assert.deepEqual(stages.filter(stage => stage.workgroupsZ).map(stage => stage.workgroupsZ),
        primaryWater === false ? [3, 3] : [12, 12]);
      assert.equal(actual.manifest.bytesPerPixel, primaryWater === false ? 1104 : 3024);
      assert.deepEqual(Object.keys(actual.files), Object.keys(original.files));
      const expected = clone(original);
      for (const [file, source] of Object.entries(original.files)) {
        if (primaryWater !== false || !targetFiles.includes(file)) {
          assert.equal(actual.files[file], source, `${file}: byte-identical`);
          continue;
        }
        const oldMain = main(baselineBuilder, source);
        const newMain = main(current.builder, actual.files[file]);
        assert.notEqual(newMain, oldMain, `${file}: detects a cached old builder`);
        assert.equal(newMain, expectedIndexedMain(oldMain, file), `${file}: exact control flow/policy/math`);
        expected.files[file] = replaceExact(source, oldMain, newMain);
        assert.equal(actual.files[file], expected.files[file], `${file}: every non-entry byte unchanged`);
        for (const [, name] of source.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
          if (name !== 'glassMain') {
            assert.equal(current.builder.functionRange(actual.files[file], name).text,
              baselineBuilder.functionRange(source, name).text, `${file}:${name}`);
          }
        }
      }
      assert.deepEqual(clone(actual), expected, 'complete graph permits no other changes');
    });
  }
}

test('exact main oracle rejects guard, math, leg load and policy mutations', () => {
  const graph = build(baseline, { primaryWater: false, maxSpheres: 32, pruneStageFunctions: false });
  for (const file of targetFiles) {
    const expected = expectedIndexedMain(main(baselineBuilder, graph.files[file]), file);
    for (const [before, after] of [
      ['base.isGlass < 0.5', 'base.isGlass < 0.6'],
      ['legCount);', 'legCount + 1.0);'],
      [file === targetFiles[0] ? '.base.legs[legIndex]' : '.parents[legIndex].leaf;',
        file === targetFiles[0] ? '.base.legs[0u]' : '.parents[0u].leaf;'],
    ]) {
      const mutated = replaceExact(expected, before, after);
      assert.throws(() => assert.equal(mutated, expected), `${file}: ${before}`);
    }
  }
});

test('default-off leaf reconstruction keeps indexed dry storage and only changes reconstructLeaf QA', () => {
  const params = { primaryWater: false, maxSpheres: 32, pruneStageFunctions: false };
  const indexed = build(current, params);
  const reconstructed = build(current, params, { reconstructLeaf: true });
  assert.equal(indexed.manifest.bytesPerPixel, 1104);
  assert.equal(reconstructed.manifest.bytesPerPixel, 912);
  assert.match(indexed.files['glass-expand.wgsl'], /let legCount = u32\(glassStageRecords\[recordIndex\]\.base\.legCount\)/);
  assert.match(reconstructed.files['glass-expand.wgsl'], /parents\[legIndex\]\.hit = resolved;/);
  assert.doesNotMatch(reconstructed.files['glass-lighting.wgsl'], /parents\[legIndex\]\.leaf/);
  assert.throws(() => build(current, { ...params, primaryWater: true }, { reconstructLeaf: true }),
    /five-stage dry Glass graph/);
  for (const file of targetFiles) {
    assert.equal(main(current.window.EngineGlassTransportBuilder, indexed.files[file]), expectedIndexedMain(
      main(baselineBuilder, build(baseline, params).files[file]), file), `${file}: indexed entry unchanged by default`);
  }
});
