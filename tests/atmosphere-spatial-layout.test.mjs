import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {
  ATMOSPHERE_SPATIAL_INVOCATIONS,
  ATMOSPHERE_SPATIAL_WORKGROUP_BYTES,
  getAtmosphereSpatialDispatch,
  transformAtmosphereSpatialLayout,
} from '../tools/candidates/atmosphere-spatial-layout.mjs';

const { ray, manifest, builder } = await loadRayTransport('direct');
const params = {
  maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, primarySkyDeferred: true,
};
const capabilities = { worldGeometry: true, primaryWater: false, clouds: false, primarySkyDeferred: true };
const base = manifest.buildRayPassWGSL(ray, 'atmosphere', params);
const ordinary = ray.createAtmosphereCooperativeCompositePassWGSL(base, capabilities);

function entryBody(source) {
  const marker = 'fn atmosphereMain(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) local: vec3u)';
  const start = source.indexOf(marker);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error('entry missing');
}

test('memory and invocation constraints stay under portable workgroup limits', () => {
  assert.equal(ATMOSPHERE_SPATIAL_WORKGROUP_BYTES, 9472);
  assert.ok(ATMOSPHERE_SPATIAL_WORKGROUP_BYTES < 16384);
  assert.equal(ATMOSPHERE_SPATIAL_INVOCATIONS, 256);
});

test('ordinary composite source stays 16x4 and is unchanged by candidate import', () => {
  assert.match(ordinary, /@compute @workgroup_size\(\s*16\s*,\s*4\s*,\s*1\s*\)/);
  assert.match(ordinary, /var<workgroup> atmospherePaths: array<vec2f, 4>;/);
  assert.match(ordinary, /var<workgroup> atmosphereSamples: array<AtmosphereSampleOptics, 48>;/);
  assert.match(ordinary, /\(group\.y \* groupsPerRow \+ group\.x\) \* 4u \+ local\.y/);
  assert.match(ordinary, /atmosphereBodyHits\[index % 4u\]/);
  assert.match(ordinary, /\(u32\(uResolution\(\)\.x\) \+ 3u\) \/ 4u/);
  const again = ray.createAtmosphereCooperativeCompositePassWGSL(base, capabilities);
  assert.equal(again, ordinary);
});

test('transform widens arrays/workgroup and transposes sample/ray locals in entry only', () => {
  const spatial = transformAtmosphereSpatialLayout(ordinary);
  assert.notEqual(spatial, ordinary);
  assert.match(spatial, /@compute @workgroup_size\(16, 16, 1\)/);
  assert.match(spatial, /var<workgroup> atmospherePaths: array<vec2f, 16>;/);
  assert.match(spatial, /var<workgroup> atmosphereSamples: array<AtmosphereSampleOptics, 192>;/);
  assert.match(spatial, /var<workgroup> atmosphereBodyHits: array<f32, 16>;/);
  assert.match(spatial, /var<workgroup> atmosphereSunDepths: array<f32, 16>;/);
  assert.match(spatial, /\(u32\(uResolution\(\)\.x\) \+ 15u\) \/ 16u/);
  assert.match(spatial, /atmosphereBodyHits\[index % 16u\]/);
  assert.match(spatial, /atmosphereSunDepths\[index % 16u\]/);

  const entry = entryBody(spatial);
  assert.match(entry, /\(group\.y \* groupsPerRow \+ group\.x\) \* 16u \+ local\.x/);
  assert.match(entry, /if \(local\.y == 12u\)/);
  assert.match(entry, /atmospherePaths\[local\.x\]/);
  assert.match(entry, /atmosphereSamples\[local\.x \* 12u \+ local\.y\]/);
  assert.match(entry, /let fi = \(f32\(local\.y\) \+ 0\.5\) \/ 12\.0/);
  assert.match(entry, /if \(local\.y == 0u && inBounds\)/);
  assert.doesNotMatch(entry, /local\.y \* 12u \+ local\.x/);
  assert.doesNotMatch(entry, /\* 4u \+ /);

  // Geometry helpers may legitimately use a different variable named local.
  // Prove all functions outside the three layout owners remain byte-identical.
  const changed = new Set(['atmosphereMain', 'atmosphereCooperativeGroupWidth', 'atmosphereCooperativeStoreResult']);
  for (const [, name] of ordinary.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (!changed.has(name)) assert.equal(builder.functionRange(spatial, name).text,
      builder.functionRange(ordinary, name).text, name);
  }

  // Optical / quadrature / half-float policy anchors preserved.
  assert.match(spatial, /for \(var i = 0u; i < 12u; i\+\+\)/);
  assert.match(spatial, /path\.y \/ 12\.0/);
  assert.match(spatial, /quantizeToF16\(getPrimarySkyColorResolved/);
  assert.match(spatial, /color = color \* \(1\.0 - atmosphereLayer\.a\) \+ atmosphereLayer\.rgb/);
  assert.equal((spatial.match(/workgroupBarrier\(\);/g) || []).length, 2);
});

test('lookup index consistency: ray slot from local.x matches compositor % 16u', () => {
  const spatial = transformAtmosphereSpatialLayout(ordinary);
  const entry = entryBody(spatial);
  assert.match(entry, /\* 16u \+ local\.x/);
  assert.match(spatial, /atmosphereBodyHits\[index % 16u\]/);
  assert.match(spatial, /atmosphereSunDepths\[index % 16u\]/);
  // Sample height stays on Y; ray slot stays on X after transpose.
  assert.match(entry, /atmosphereSamples\[local\.x \* 12u \+ local\.y\]/);
  assert.match(entry, /atmosphereSamples\[local\.x \* 12u \+ i\]/);
});

test('fail-closed on malformed, stale, segment-only, and repeated transformed input', () => {
  assert.throws(() => transformAtmosphereSpatialLayout(null), /module required/);
  assert.throws(() => transformAtmosphereSpatialLayout(''), /policy changed/);
  assert.throws(() => transformAtmosphereSpatialLayout(ordinary.replace(
    'var<workgroup> atmospherePaths: array<vec2f, 4>;',
    'var<workgroup> atmospherePaths: array<vec2f, 8>;',
  )), /policy changed/);
  const spatial = transformAtmosphereSpatialLayout(ordinary);
  assert.throws(() => transformAtmosphereSpatialLayout(spatial), /already transformed/);
  const segment = ray.createAtmosphereCooperativeSegmentPassWGSL(base, {
    worldGeometry: true, primaryWater: false,
  });
  assert.throws(() => transformAtmosphereSpatialLayout(segment), /policy changed|atmosphereMain/);
});

test('CPU exhaustive coverage for odd dimensions and dispatch limits', () => {
  for (const [width, height] of [[1, 1], [1, 19], [3, 7], [15, 5], [16, 5], [17, 9], [31, 7], [64, 65]]) {
    const grid = getAtmosphereSpatialDispatch(width, height);
    const indices = new Set();
    for (let y = 0; y < grid.groupsY; y++) {
      for (let x = 0; x < grid.groupsX; x++) {
        for (let lane = 0; lane < 16; lane++) {
          const index = (y * grid.groupsX + x) * 16 + lane;
          if (index >= grid.queryCount) continue;
          assert.equal(indices.has(index), false);
          indices.add(index);
        }
      }
    }
    assert.equal(indices.size, width * height);
    assert.equal(grid.groupsX, Math.ceil(width / 16));
    assert.equal(grid.groupsZ, 1);
  }
  for (const [width, height] of [[1920, 1080], [3840, 2160], [8192, 8192]]) {
    const grid = getAtmosphereSpatialDispatch(width, height);
    assert.ok(grid.groupsX <= 65535 && grid.groupsY <= 65535);
    assert.equal(grid.queryCount, width * height);
    assert.ok(grid.groupsX * grid.groupsY * 16 >= grid.queryCount);
  }
  for (const values of [[0, 1], [1, -1], [1.5, 2], [Infinity, 2], [65536, 65536], [17, 2, 1]]) {
    assert.throws(() => getAtmosphereSpatialDispatch(...values), /dimensions|overflow|group limit/);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('optional actual Naga validation of transformed composite', {
  skip: !(validator && existsSync(validator)),
}, () => {
  const spatial = transformAtmosphereSpatialLayout(ordinary);
  const result = spawnSync(validator, [], {
    input: spatial, encoding: 'utf8', windowsHide: true, timeout: 60000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
