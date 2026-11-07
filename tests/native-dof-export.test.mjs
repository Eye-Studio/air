import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const assembler = read('native/tools/assemble-shaders.mjs');
const build = read('native/build.rs');
const specs = [
  ['ray-dof-prefilter.js', 'dof_prefilter.wgsl', 'createRayDofLayerPrefilterWGSL', 'dofPrefilterMain'],
  ['ray-dof-reduce.js', 'dof_reduce.wgsl', 'createRayDofReduceWGSL', 'dofReduceMain'],
  ['ray-dof-binned-gather.js', 'dof_gather.wgsl', 'createRayDofBinnedGatherWGSL', 'dofGatherMain'],
  ['ray-dof-disc-gather.js', 'dof_disc_gather.wgsl', 'createRayDofDiscGatherWGSL', 'dofGatherMain'],
  ['ray-dof-area-gather.js', 'dof_area_gather.wgsl', 'createRayDofAreaGatherWGSL', 'dofGatherMain'],
  ['ray-dof-coherent.js', 'dof_coherent_prefilter.wgsl', 'createRayDofCoherentPrefilterWGSL', 'dofPrefilterMain'],
  ['ray-dof-coherent.js', 'dof_coherent_reduce.wgsl', 'createRayDofCoherentReduceWGSL', 'dofReduceMain'],
  ['ray-dof-coherent.js', 'dof_coherent_gather.wgsl', 'createRayDofCoherentGatherWGSL', 'dofGatherMain'],
  ['ray-dof-split.js', 'dof_split_gather.wgsl', 'createRayDofSplitGatherWGSL', 'dofGatherMain'],
  ['ray-dof-split.js', 'dof_split_coarse_gather.wgsl', 'createRayDofSplitCoarseGatherWGSL', 'dofCoarseGatherMain'],
  ['ray-dof-split.js', 'dof_split_reconstruct.wgsl', 'createRayDofSplitReconstructWGSL', 'dofReconstructMain'],
  ['ray-dof-composite.js', 'dof_composite.wgsl', 'createRayDofCompositeWGSL', 'dofCompositeMain'],
  ['ray-dof-reactive.js', 'dof_reactive_seed.wgsl', 'createRayDofReactiveSeedWGSL', 'dofReactiveSeedMain'],
];

test('native explicit module list loads the shared factories after the CoC helper', () => {
  const list = assembler.slice(assembler.indexOf('const rayFiles ='), assembler.indexOf('for (const file of rayFiles)'));
  const entries = [...list.matchAll(/'([^']+\.js)'/g)].map(m => m[1]);
  for (const [file] of specs) {
    assert.equal(entries.filter(p => p === 'shaders/webgpu/' + file).length, 1);
    assert.ok(entries.indexOf('shaders/webgpu/' + file) > entries.indexOf('shaders/webgpu/ray-finish-fast-entry.js'));
  }
});

test('actual standalone export block writes exact shared factory bytes without Y rewriting', () => {
  const context = { window: {} };
  for (const file of ['ray-finish-fast-entry.js', ...specs.map(s => s[0])])
    vm.runInNewContext(read('shaders/webgpu/' + file), context);
  const ray = context.window.EngineShaderChunks.webgpuRay;
  const outputs = new Map();
  const start = assembler.indexOf('// Standalone shared DOF modules only;');
  const end = assembler.indexOf('\nconst sceneAbi', start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(assembler.slice(start, end), { ray, outDir: 'output',
    join: (...parts) => parts.join('/'), writeFileSync: (file, code) => {
      assert.ok(!outputs.has(file)); outputs.set(file, code);
    } });
  assert.equal(outputs.size, specs.length + 2);
  for (const [, file, factory, entry] of specs) {
    assert.equal(outputs.get('output/' + file), ray[factory]());
    assert.match(outputs.get('output/' + file), new RegExp('fn ' + entry + '\\('));
  }
  for (const axis of ['horizontal', 'vertical']) {
    assert.equal(outputs.get(`output/dof_reactive_${axis}.wgsl`), ray.createRayDofReactiveDilateWGSL(axis));
  }
  assert.equal((outputs.get('output/dof_prefilter.wgsl').match(/texture_storage_2d<rgba16float, write>/g) || []).length, 4);
});

test('build deliberately Naga-validates each standalone module without registering graph passes', () => {
  const start = build.indexOf('fn validate_dof_wgsl(');
  const end = build.indexOf('\nfn validate_exposure_meter_wgsl', start);
  assert.ok(start > build.indexOf('validate_dof_wgsl(manifest);') && end > start);
  const validator = build.slice(start, end);
  for (const [, file, , entry] of specs) {
    assert.ok(validator.includes('"' + file + '"')); assert.ok(validator.includes('"' + entry + '"'));
  }
  for (const token of ['naga::front::wgsl::parse_str', 'naga::valid::Validator::new', '.validate(&module)',
    'module.entry_points.len()', 'naga::ShaderStage::Compute', 'ep.workgroup_size',
    'actual, expected', 'struct_location_count']) assert.ok(validator.includes(token), token);
  const manifest = read('shaders/webgpu/ray-pass-manifest.js');
  for (const [, file, factory] of specs) {
    assert.ok(!manifest.includes(file)); assert.ok(!manifest.includes(factory));
  }
});
