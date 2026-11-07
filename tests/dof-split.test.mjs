import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { window: {} };
const load = name => vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${name}.js`, import.meta.url), 'utf8'), context);
for (const name of ['wgsl-module-selector', 'ray-finish-fast-entry', 'ray-dof-prefilter', 'ray-dof-reduce',
  'ray-dof-disc-gather', 'ray-dof-area-gather', 'ray-dof-coherent']) load(name);
const ray = context.window.EngineShaderChunks.webgpuRay;
const defaults = ['createRayDofLayerPrefilterWGSL', 'createRayDofReduceWGSL', 'createRayDofAreaGatherWGSL', 'createRayDofCoherentGatherWGSL'];
const before = defaults.map(name => ray[name]());
load('ray-dof-split');
const fine = ray.createRayDofSplitGatherWGSL(), coarse = ray.createRayDofSplitCoarseGatherWGSL();
const reconstruct = ray.createRayDofSplitReconstructWGSL();
const fn = (source, name) => context.window.EngineWgslModuleSelector.functionRange(source, name).text;

test('split factories preserve defaults and reuse all canonical helpers byte-for-byte', () => {
  assert.deepEqual(defaults.map(name => ray[name]()), before);
  const marker = '@compute @workgroup_size(8,8)';
  const header = before[3].slice(0, before[3].indexOf(marker));
  assert.ok(fine.startsWith(header)); assert.ok(coarse.startsWith(header));
  for (const name of ['areaQuarter', 'areaPrimitive', 'areaDiscWeight', 'maximumRadius', 'localMaximum']) {
    assert.equal(fn(fine, name), fn(before[3], name));
    assert.equal(fn(coarse, name), fn(before[3], name));
  }
  assert.equal(fn(fine, 'splitGather'), fn(coarse, 'splitGather'));
});

test('full-radius source partition is complementary across the entire 4..8 transition', () => {
  assert.match(fine, /let split = smoothstep\(4\.0, 8\.0, radius\);\s*let band = select\(1\.0 - split, split, coarse\)/);
  assert.ok(fine.indexOf('let radius = min(abs(radii[i]), 32.0)') < fine.indexOf('let split = smoothstep'));
  const split = r => { const t = Math.min(1, Math.max(0, (r - 4) / 4)); return t * t * (3 - 2 * t); };
  for (const r of [0, .5002, 2, 4, ...Array.from({ length: 257 }, (_, i) => 4 + i / 64), 8, 24, 32]) {
    const large = split(r), small = 1 - large;
    assert.ok(small >= 0 && large >= 0); assert.equal(small + large, 1);
    if (r <= 4) assert.equal(large, 0);
    if (r >= 8) assert.equal(small, 0);
  }
  assert.match(fine, /if \(band <= 0\.0\) \{ continue; \}/);
});

test('per-source positions, radius scaling and quarter-grid density remain explicit', () => {
  assert.match(fine, /let delta = vec2f\(virtualCell\) - center/);
  assert.match(fine, /let offset = delta \+ vec2f\(subpixel\) \* 0\.5 - 0\.25/);
  assert.match(fine, /let scale = select\(1\.0, 0\.5, coarse\)/);
  assert.match(fine, /areaDiscWeight\(offset \* scale, radius \* scale\)/);
  assert.match(fine, /let density = select\(0\.25, 0\.0625, coarse\)/);
  assert.match(fine, /vec4f\(color \* coverage, coverage\) \* \(density \* band \* weight\)/);
  assert.match(fine, /if \(radii\[i\] < 0\.0\) \{ result.nearLayer \+= contribution; \} else \{ result.farLayer \+= contribution; \}/);
  assert.match(coarse, /splitGather\(vec2f\(sourcePixel\) \+ 0\.5, maximum, true\)/);
  for (let j = 0; j < 5; j++) for (let cell = -2; cell < 6; cell++) for (let lane = 0; lane < 4; lane++) {
    const sub = (lane & 1) * .5;
    assert.equal(cell - (2 * j + .5) + sub - .25, cell - 2 * j + sub - .75);
  }
  assert.equal(.0625 * 4, .25); // Interior upsampling density, not border/shape proof.
});

test('fine and coarse entrypoints dispatch dense independent domains with four storage bindings', () => {
  assert.match(fine, /fn dofGatherMain\(/); assert.match(fine, /gid.xy >= size/);
  assert.match(coarse, /fn dofCoarseGatherMain\(/); assert.match(coarse, /gid.xy >= coarseSize/);
  assert.match(coarse, /let sourcePixel = gid.xy \* 2u/);
  assert.match(fine, /splitGather\(vec2f\(gid.xy\), maximum, false\)/);
  for (const source of [fine, coarse]) {
    assert.equal((source.match(/@compute/g) || []).length, 1);
    assert.equal((source.match(/texture_storage_2d<rgba16float, write>/g) || []).length, 4);
    for (let b = 0; b < 7; b++) assert.equal((source.match(new RegExp(`@binding\\(${b}\\)`, 'g')) || []).length, 1);
    assert.doesNotMatch(source, /gid\.[xy]\s*(?:%|&)|gid\.xy\s*(?:%|&)|var<private>|workgroupBarrier/);
  }
  const fineEntry = fn(fine, 'dofGatherMain'), coarseEntry = fn(coarse, 'dofCoarseGatherMain');
  assert.doesNotMatch(fineEntry, /textureStore\(nearCoarseOut|textureStore\(farCoarseOut/);
  assert.doesNotMatch(coarseEntry, /textureStore\(nearOut|textureStore\(farOut/);
});

test('small-path source-search reach is bounded by five cells', () => {
  assert.match(fine, /let limit = select\(min\(maximum, 8\.0\), maximum, coarse\)/);
  assert.match(fine, /ceil\(limit \* 0\.5 \+ select\(0\.75, 1\.25, coarse\)\)/);
  for (let i = 0; i <= 320; i++) assert.ok(Math.ceil(Math.min(i / 10, 8) * .5 + .75) <= 5);
  assert.match(fine, /for \(var y = -reach; y <= reach; y\+\+\)/);
  assert.match(fine, /for \(var x = -reach; x <= reach; x\+\+\)/);
});

test('odd-size reconstruction uses actual coarse lattice centers, not stretched half-size UVs', () => {
  assert.match(reconstruct, /let coarseSize = \(size \+ vec2u\(1u\)\) \/ 2u/);
  assert.match(reconstruct, /let uv = \(vec2f\(gid.xy\) \+ 0\.5\) \/ \(vec2f\(coarseSize\) \* 2\.0\)/);
  for (const size of [1, 2, 3, 5, 31, 40, 65]) {
    const n = Math.ceil(size / 2);
    for (let p = 0; p < size; p++) {
      const uv = (p + .5) / (2 * n), coarseIndex = uv * n - .5;
      assert.equal(2 * coarseIndex + .5, p);
    }
  }
  assert.equal((reconstruct.match(/texture_storage_2d<rgba16float, write>/g) || []).length, 2);
  assert.match(reconstruct, /textureLoad\(nearFine, pixel, 0\) \+ textureSampleLevel\(nearCoarse/);
  assert.match(reconstruct, /textureLoad\(farFine, pixel, 0\) \+ textureSampleLevel\(farCoarse/);
});

test('factory options and source seam fail closed', () => {
  assert.throws(() => ray.createRayDofSplitGatherWGSL({ coarseOnly: 1 }), /boolean/);
  const original = ray.createRayDofCoherentGatherWGSL;
  try { ray.createRayDofCoherentGatherWGSL = () => original().replace('@compute @workgroup_size(8,8)', 'changed');
    assert.throws(() => ray.createRayDofSplitGatherWGSL(), /seam/);
  } finally { ray.createRayDofCoherentGatherWGSL = original; }
});
