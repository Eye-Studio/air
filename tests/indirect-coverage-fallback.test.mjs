import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPointSkyControllerProgram } from '../tools/point-sky-controller-gpu.mjs';
import { buildIndirectSkyContinuation } from '../shaders/webgpu/indirect-sky-continuation.mjs';
import { specializeIndirectCoverageFallback as specialize } from '../shaders/webgpu/indirect-coverage-fallback.mjs';
import { planIndirectContinuation, withIndirectTileUniforms } from '../engine/render/indirect-continuation-plan.mjs';

const p = await buildPointSkyControllerProgram();
const graph = buildIndirectSkyContinuation({ canonical: p.canonical, selector: p.selector, bodyRadius: 6371000,
  sceneLayout: { entries: p.contracts.sceneLayout }, indirectLayout: { entries: p.contracts.layouts.indirect },
  fieldLayout: { entries: [{ binding: 0, visibility: 4, texture: { sampleType: 'unfilterable-float' } },
    { binding: 1, visibility: 4, buffer: { type: 'uniform', minBindingSize: 80 } }] } });
const classify = graph.stages.find(s => s.id === 'classify');
const reset = 'indirectSkyState.pixels[index].metadata = vec4u(0u);';

test('only classify changes; cloned sorted mask ABI stays at two SSBOs and fits dynamic layout helper', () => {
  const before = structuredClone(classify), out = specialize(classify);
  assert.deepEqual(classify, before);
  for (const s of graph.stages) if (s !== classify) assert.equal(specialize(s), s);
  assert.equal(classify.storageBuffers, 1); assert.equal(out.storageBuffers, 2); assert.ok(out.storageBuffers <= 8);
  assert.deepEqual(out.bindGroups[3].entries.map(e => e.binding), [4, 5]);
  assert.deepEqual(out.bindGroups[3].entries[1],
    { binding: 5, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 4 } });
  assert.equal(out.resources['3:5'], 'coverageMask');
  const { '3:5': mask, ...rest } = out.resources;
  assert.equal(mask, 'coverageMask'); assert.deepEqual(rest, classify.resources);
  assert.deepEqual(out.bindGroups.slice(0, 3), classify.bindGroups.slice(0, 3));
  const dynamic = withIndirectTileUniforms(out);
  assert.deepEqual(dynamic.bindGroups[3].entries[1], out.bindGroups[3].entries[1]);
  assert.equal(dynamic.bindGroups[3].entries[1].buffer.hasDynamicOffset, undefined);
});

test('metadata reset precedes bounds and coverage skips; physical classify body is byte-identical', () => {
  const out = specialize(classify), start = out.code.indexOf(reset), end = out.code.indexOf('\n  let pixel =', start);
  assert.ok(start >= 0 && end > start);
  const gate = out.code.slice(start, end);
  assert.match(gate, /indirectCoverageFallbackPixel >= indirectCoverageFallbackResolution/);
  assert.match(gate, /indirectCoverageFallbackIndex >= arrayLength\(&indirectCoverageFallbackMask\)/);
  assert.match(gate, /indirectCoverageFallbackMask\[indirectCoverageFallbackIndex\] != 0u/);
  assert.ok(gate.indexOf(reset) < gate.indexOf('return;'));
  assert.ok(gate.indexOf('arrayLength') < gate.indexOf('Mask[indirectCoverageFallbackIndex]'));
  const declaration = '@group(3) @binding(5) var<storage, read> indirectCoverageFallbackMask: array<u32>;\n';
  assert.ok(out.code.startsWith(declaration));
  assert.equal(out.code.slice(declaration.length).replace(gate, reset), classify.code);
  assert.doesNotMatch(gate, /uEyeOffset|texture|trace|sample|radiance|collision|camera/i);
});

test('double patch, reset drift, binding collision and SSBO overflow fail closed', () => {
  assert.throws(() => specialize(specialize(classify)), /double patch/);
  for (const code of [classify.code.replace(reset, ''), classify.code + '\n' + reset])
    assert.throws(() => specialize({ ...classify, code }), /drift/);
  const collision = structuredClone(classify);
  collision.bindGroups[3].entries.push({ binding: 5 });
  assert.throws(() => specialize(collision), /drift/);
  assert.throws(() => specialize({ ...classify, resources: { ...classify.resources, '3:5': 'other' } }), /drift/);
  for (const storageBuffers of [8, -1, NaN, undefined])
    assert.throws(() => specialize({ ...classify, storageBuffers }), /budget/);
});

// Execute only the injected integer gate, not the physical WGSL body. Reset a
// stale per-tile validity word before every skip to model resolve admission.
function mockGate(stage) {
  const at = stage.code.indexOf(reset), end = stage.code.indexOf('\n  let pixel =', at);
  const gate = stage.code.slice(at + reset.length, end)
    .replace('indirectSkyTile.origin\n    + vec2u(index % indirectSkyTile.size.x, index / indirectSkyTile.size.x)',
      '[tile.origin[0] + index % tile.size[0], tile.origin[1] + Math.floor(index / tile.size[0])]')
    .replace('vec2u(uResolution())', 'resolution')
    .replace('any(indirectCoverageFallbackPixel >= indirectCoverageFallbackResolution)',
      'indirectCoverageFallbackPixel.some((v,c) => v >= indirectCoverageFallbackResolution[c])')
    .replaceAll('indirectCoverageFallbackPixel.y', 'indirectCoverageFallbackPixel[1]')
    .replaceAll('indirectCoverageFallbackPixel.x', 'indirectCoverageFallbackPixel[0]')
    .replace('u32(uResolution().x)', 'resolution[0]')
    .replace('arrayLength(&indirectCoverageFallbackMask)', 'indirectCoverageFallbackMask.length')
    .replaceAll('0u', '0').replaceAll('return;', 'return false;');
  return new Function('tile', 'index', 'resolution', 'indirectCoverageFallbackMask', gate + '\nreturn true;');
}

test('full/odd views and eye offsets execute exact holes only under tile permutations', () => {
  const gate = mockGate(specialize(classify));
  for (const [width, height, eye] of [[128, 97, 0], [65, 3, 5], [3, 65, 17], [1, 1, 9]]) {
    const plan = planIndirectContinuation({ width, height });
    for (const mode of ['holes', 'covered', 'mixed']) {
      const mask = Array.from({ length: width * height }, (_, i) => mode === 'holes' ? 0 : mode === 'covered' ? 2 : i % 4);
      const expected = mask.flatMap((v, i) => v === 0 ? [i] : []);
      for (const tiles of [plan.tiles, [...plan.tiles].reverse()]) {
        const visited = [], stale = { valid: 1 }, reads = [];
        const boundedMask = new Proxy(mask, { get(a, key) {
          if (/^\d+$/.test(String(key))) { assert.ok(Number(key) < a.length); reads.push(Number(key)); }
          return a[key];
        } });
        for (const tile of tiles) for (let index = tile.pixels - 1; index >= 0; index--) {
          stale.valid = 0; // Actual reset appears before the injected gate.
          const execute = gate(tile, index, [width, height], boundedMask);
          if (!execute) { assert.equal(stale.valid, 0); continue; }
          const x = tile.origin[0] + index % tile.size[0], y = tile.origin[1] + Math.floor(index / tile.size[0]);
          assert.ok(x + eye >= eye && x + eye < eye + width);
          stale.valid = 1; visited.push(y * width + x);
        }
        assert.deepEqual(visited.sort((a, b) => a - b), expected);
        assert.equal(new Set(reads).size, width * height);
      }
    }
  }
});

test('full-resolution and short-mask bounds return before out-of-range reads', () => {
  const gate = mockGate(specialize(classify)), reads = [];
  const mask = new Proxy([0, 0], { get(a, key) {
    if (/^\d+$/.test(String(key))) { reads.push(Number(key)); assert.ok(Number(key) < a.length); }
    return a[key];
  } });
  assert.equal(gate({ origin: [2, 0], size: [1, 1] }, 0, [2, 2], mask), false);
  assert.equal(gate({ origin: [0, 2], size: [1, 1] }, 0, [2, 2], mask), false);
  assert.equal(gate({ origin: [0, 1], size: [1, 1] }, 0, [2, 2], mask), false);
  assert.deepEqual(reads, []);
  assert.equal(gate({ origin: [1, 0], size: [1, 1] }, 0, [2, 2], mask), true);
  assert.deepEqual(reads, [1]);
});
