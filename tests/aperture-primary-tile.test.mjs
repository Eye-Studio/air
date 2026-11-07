import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createPixelApertureVisibility } from '../shaders/webgpu/aperture-pixel-transport.mjs';
import { createTiledAperturePrimary, APERTURE_PRIMARY_TILE_DECLARATION,
  APERTURE_PRIMARY_TILE_GUARD } from '../shaders/webgpu/aperture-primary-tile.mjs';

const ordinary = await loadRayTransport('glass'), h = withApertureLensState(ordinary);
const range = h.window.EngineDirectTransportBuilder.functionRange;
const base = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false,
  cloudTransport: false, lineLighting: false };

for (const [label, extra] of [['Lab', {}], ['world', { worldGeometry: true }],
  ['overview', { worldGeometry: true, globalRelief: true, reliefSourceCapability: 'overview-v1' }]])
  test(`${label} entry is exactly reversible, all non-entry source bytes unchanged`, () => {
    const params = { ...base, ...extra }, before = createPixelApertureVisibility({ h, params });
    const code = createTiledAperturePrimary({ h, params });
    assert.equal(createTiledAperturePrimary({ h, params, source: before }), code);
    assert.equal(createPixelApertureVisibility({ h, params }), before);
    const oldEntry = range(before, 'apertureVisibilityMain').text;
    const entry = range(code, 'apertureVisibilityMain').text;
    const restored = entry.replace(APERTURE_PRIMARY_TILE_GUARD, '').replaceAll('qaApertureGlobalGid', 'gid');
    assert.equal(restored, oldEntry);
    assert.equal(code.slice(APERTURE_PRIMARY_TILE_DECLARATION.length).replace(entry, oldEntry), before);
    assert.match(code, /@group\(3\) @binding\(0\) var<uniform> qaAperturePrimaryTile: vec4u/);
    assert.equal((code.match(/@compute/g) ?? []).length, 1);
    assert.equal((code.match(/@group\(3\)/g) ?? []).length, 1);
    assert.match(entry, /aperturePixelLensAt\(qaApertureGlobalGid.xy, apertureSequence\)/);
    assert.match(entry, /proPixelCoord\(qaApertureGlobalGid\)/);
    assert.match(entry, /qaApertureGlobalGid.xy \/ 8u/);
    assert.match(entry, /qaApertureGlobalGid.z != 0u/);
    assert.ok(entry.indexOf('let qaApertureGlobalGid') < entry.indexOf('aperturePixelSequenceValid'));
    assert.ok(entry.indexOf('let qaApertureGlobalGid') < entry.indexOf('textureDimensions'));
    assert.ok(entry.indexOf('qaTileOrigin > qaTileViewSize') < entry.indexOf('qaTileViewSize - qaTileOrigin'));
    assert.ok(entry.indexOf('qaTileExtent > qaTileViewSize - qaTileOrigin') < entry.indexOf('qaTileOrigin + gid.xy'));
    assert.doesNotMatch(entry.slice(entry.indexOf('let qaApertureGlobalGid') + 'let qaApertureGlobalGid = vec3u(qaTileOrigin + gid.xy, gid.z);'.length), /\bgid\b/);
  });

test('Off ordinary factories and aliases are not mutated; unquantized or changed sources reject', () => {
  const before = ordinary.manifest.buildRayPassWGSL(ordinary.ray, 'apertureVisibility', base);
  const source = createPixelApertureVisibility({ h, params: base });
  createTiledAperturePrimary({ h, params: base });
  assert.equal(ordinary.manifest.buildRayPassWGSL(ordinary.ray, 'apertureVisibility', base), before);
  assert.throws(() => createTiledAperturePrimary({ h: ordinary, params: base }), /stored-lens/);
  for (const changed of [source + '\n// drift', source + '\n@group(3) @binding(0) var<uniform> clash:vec4u;',
    source.replace('proPixelCoord(gid)', 'proPixelCoord(vec3u(0u))')])
    assert.throws(() => createTiledAperturePrimary({ h, params: base, source: changed }), /source drift/);
  const tiled = createTiledAperturePrimary({ h, params: base });
  assert.throws(() => createTiledAperturePrimary({ h, params: base, source: tiled }), /source drift/);
});

test('tile guard arithmetic model rejects zero/outside/overflow before forming global coordinates', () => {
  // Independent integer model of the published guard, not GPU execution proof.
  const map = (view, tile, gid) => {
    const [x, y, w, z] = tile;
    if (w === 0 || z === 0 || gid[0] >= w || gid[1] >= z) return null;
    if (x > view[0] || y > view[1]) return null;
    if (w > view[0] - x || z > view[1] - y) return null;
    return [x + gid[0], y + gid[1], gid[2]];
  };
  assert.deepEqual(map([96, 64], [88, 56, 8, 8], [7, 7, 0]), [95, 63, 0]);
  assert.deepEqual(map([13, 9], [8, 8, 5, 1], [4, 0, 2]), [12, 8, 2]);
  for (const tile of [[0, 0, 0, 1], [0, 0, 1, 0], [13, 0, 1, 1], [0, 9, 1, 1],
    [0xffffffff, 0, 2, 1], [1, 1, 0xffffffff, 1]]) assert.equal(map([13, 9], tile, [0, 0, 0]), null);
  assert.equal(map([13, 9], [8, 8, 5, 1], [5, 0, 0]), null);
  const visited = new Set();
  for (const tile of [[0, 0, 8, 9], [8, 0, 5, 9]])
    for (let y = 0; y < 16; y++) for (let x = 0; x < 8; x++) {
      const global = map([13, 9], tile, [x, y, 0]);
      if (global) { const key = global.slice(0, 2).join(); assert.equal(visited.has(key), false); visited.add(key); }
    }
  assert.equal(visited.size, 13 * 9);
});
