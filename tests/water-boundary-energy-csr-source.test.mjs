import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assembleBoundaryEnergyCsr,
  BOUNDARY_ENERGY_CSR_ANCHORS,
  BOUNDARY_ENERGY_CSR_LIMITS,
  BOUNDARY_ENERGY_CSR_REPLACEMENT_COUNT,
} from '../engine/water/boundary-energy-csr-source.mjs';

const original = readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');

test('anchor inventory matches the all-pairs boundary shader exactly once each', () => {
  assert.equal(BOUNDARY_ENERGY_CSR_LIMITS.maxCombined, 65536);
  assert.equal(BOUNDARY_ENERGY_CSR_LIMITS.maxEdges, 16_000_000);
  assert.equal(BOUNDARY_ENERGY_CSR_ANCHORS.length, 9);
  assert.equal(BOUNDARY_ENERGY_CSR_REPLACEMENT_COUNT, 9);
  assert.ok(Object.isFrozen(BOUNDARY_ENERGY_CSR_ANCHORS));
  for (const anchor of BOUNDARY_ENERGY_CSR_ANCHORS) {
    assert.ok(Object.isFrozen(anchor));
    assert.equal(anchor.count, 1);
    assert.equal(original.split(anchor.needle).length - 1, 1);
    assert.equal(original.split(anchor.next).length - 1, 0);
  }
  assert.equal(original.split('for (var j = 0u; j < n; j++)').length - 1, 2);
  assert.equal(original.split('512u').length - 1, 8);
  assert.match(original, /count \* count/);
});

test('CSR assembly keeps one force/density body, 64B physics and four entries', () => {
  const wgsl = assembleBoundaryEnergyCsr(original);
  assert.equal(wgsl.split('fn shape(').length, 2);
  assert.equal(wgsl.split('fn pairWeight(').length, 2);
  assert.equal(wgsl.split('let forcePrefactor = 2.0 * params.physical.x / 81.0;').length, 2);
  assert.match(wgsl, /candidate\[i\] = vec4f\(force, 0\.0\);/);
  assert.match(wgsl, /1\.1754943508222875e-38/);
  assert.match(wgsl, /control\(countF,countB,maxEdges,0\)/);
  assert.match(wgsl, /physical\(spacing,epsilon,0,0\)/);
  assert.match(wgsl, /gamma\(gammaFV,gammaFB,gammaBV,gammaBF\)/);
  assert.doesNotMatch(wgsl, /512u|maxVisits|count \* count|for \(var j = 0u; j < n; j\+\+\)/);
  assert.equal(wgsl.split('@compute @workgroup_size(64)').length - 1, 4);
  for (const name of ['clearSurfaceTension', 'densitySurfaceTension', 'forceSurfaceTension', 'publishSurfaceTension']) {
    assert.equal(wgsl.split(`fn ${name}(`).length, 2);
  }
  assert.match(wgsl, /@group\(0\) @binding\(7\) var<storage, read> offsets: array<u32>;/);
  assert.match(wgsl, /@group\(0\) @binding\(8\) var<storage, read> neighbors: array<u32>;/);
  assert.match(wgsl, /c\.z > 16000000u/);
  assert.doesNotMatch(wgsl, /n > c\.z/);
  assert.equal(wgsl.split('65536u').length - 1, 7);
  assert.match(wgsl, /arrayLength\(&offsets\) != n \+ 1u/);
  assert.match(wgsl, /arrayLength\(&neighbors\) < 1u \|\| arrayLength\(&neighbors\) > c\.z/);
  assert.match(wgsl, /offsets\[0\] != 0u \|\| offsets\[n\] > arrayLength\(&neighbors\)/);
  assert.match(wgsl, /if \(!sawSelf\) \{ fail\(\); return; \}/);
  assert.equal(wgsl.split('if (!sawSelf)').length - 1, 1);
  assert.match(wgsl, /start > end \|\| end > last \|\| \(end - start\) > n/);
  assert.match(wgsl, /j >= n \|\| \(previous != 0xffffffffu && j <= previous\)/);
  assert.match(wgsl, /atomicLoad\(&status\[2\]\) == offsets\[count\]/);
  assert.match(wgsl, /atomicAdd\(&status\[2\], end - start\);/);
  assert.doesNotMatch(wgsl, /atomicAdd\(&status\[2\], 1u\)/);
  assert.match(wgsl, /Success writes only the active prefix/);
  assert.match(wgsl, /published\[i\] = frozen\[i\]/);
  assert.equal(wgsl.split(original).length - 1, 0);
});

test('changed or duplicated anchors fail closed without a copied full shader', () => {
  for (const value of [undefined, '', 42, {}, null]) {
    assert.throws(() => assembleBoundaryEnergyCsr(value), /missing source/);
  }
  assert.throws(() => assembleBoundaryEnergyCsr(assembleBoundaryEnergyCsr(original)), /already indexed/);
  for (const anchor of BOUNDARY_ENERGY_CSR_ANCHORS) {
    assert.throws(() => assembleBoundaryEnergyCsr(original.replace(anchor.needle, `changed-${anchor.id}`)),
      /changed source anchor count 1/);
    assert.throws(() => assembleBoundaryEnergyCsr(original.replace(anchor.needle, anchor.needle + anchor.needle)),
      /changed source anchor count 1/);
    assert.throws(() => assembleBoundaryEnergyCsr(original.replace(anchor.needle, '')),
      /changed source anchor count 1/);
  }
});
