import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

// Bounded candidate oracle, not GPU equivalence or cost acceptance. If the
// candidate is rejected, archive this test rather than promoting its contract.
const baselineSHA256 = '2522208567fe9506beb178b523a687a256b8885bde702b0114f140f61442e317';
const currentSource = readFileSync(new URL('../shaders/webgpu/ray-glass-transport-builder.js', import.meta.url), 'utf8')
  .replace(/\r\n/g, '\n');
const oldBase = '  let base = glassStageRecords[recordIndex].base;';
const newCount = '  let legCount = u32(glassStageRecords[recordIndex].base.legCount);';
const oldLoop = 'legIndex < u32(base.legCount)';
const newLoop = 'legIndex < legCount';
const oldLoad = '    let leg = base.legs[legIndex];';
const newLoad = '    let leg = glassStageRecords[recordIndex].base.legs[legIndex];';
const oldGuard = 'if (legIndex >= u32(base.legCount)) { return; }';
const newGuard = 'if (legIndex >= legCount) { return; }';

function replaceExact(source, before, after, count = 1) {
  assert.equal(source.split(before).length - 1, count, `exact marker count: ${before}`);
  return source.split(before).join(after);
}

let baselineSource = replaceExact(currentSource, newCount, oldBase, 2);
baselineSource = replaceExact(baselineSource, newLoop, oldLoop);
baselineSource = replaceExact(baselineSource, newLoad, oldLoad);
baselineSource = replaceExact(baselineSource, newGuard, oldGuard);
// Reviewed against git show c2160be0:shaders/webgpu/ray-glass-transport-builder.js.
// Only CRLF is normalized; no Git executable/history is needed to run this test.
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
const build = (loaded, params) => loaded.manifest.buildGlassTransportWGSL(loaded.ray, params);
const main = (builder, source) => builder.functionRange(source, 'glassMain').text;
const targetFiles = ['glass-expand.wgsl', 'glass-lighting.wgsl', 'glass-solar-lighting.wgsl'];

function expectedMain(original, file) {
  let expected = replaceExact(original, oldBase, newCount);
  if (file === 'glass-expand.wgsl') {
    expected = replaceExact(expected, oldLoop, newLoop);
    return replaceExact(expected, oldLoad, newLoad);
  }
  return replaceExact(expected, oldGuard, newGuard);
}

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
      // Includes helper source and any graph metadata outside files, too.
      const expected = clone(original);
      for (const [file, source] of Object.entries(original.files)) {
        if (primaryWater !== false || !targetFiles.includes(file)) {
          assert.equal(actual.files[file], source, `${file}: byte-identical`);
          continue;
        }
        const oldMain = main(baselineBuilder, source);
        const newMain = main(current.builder, actual.files[file]);
        assert.notEqual(newMain, oldMain, `${file}: detects a cached old builder`);
        assert.equal(newMain, expectedMain(oldMain, file), `${file}: exact control flow/policy/math`);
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
    const expected = expectedMain(main(baselineBuilder, graph.files[file]), file);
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
