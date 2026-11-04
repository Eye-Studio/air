import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createFineRelief, fineReliefPlan, fineReliefSourceSnapshot, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import { createFineReliefRenderLod } from '../engine/terrain/fine-relief-render-lod.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';

const R = 6371000;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const wrap = n => n - 360 * Math.floor(n / 360);
let fixtures;
function setup() {
  return fixtures ??= Promise.all([[46.5, 9.5, 1], [0, 179.5, 3]].map(async ([lat, lon, levelIndex]) => {
    const plan = fineReliefPlan(lat, lon);
    const base = decodeGlobalRelief(encodeGlobalRelief(16, 8,
      Float32Array.from({ length: 128 }, (_, i) => 100 + 35 * Math.sin(i / 3))));
    const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
      values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) => {
        const gx = ((x * 300 + n % TILE_SIZE - 1) % 21600 + 21600) % 21600;
        const gy = y * 300 + Math.floor(n / TILE_SIZE) - 1;
        return 1500 + 400 * Math.sin(gx / 23) + 300 * Math.cos(gy / 17);
      }) }));
    const canonical = createFineRelief(base, tiles, { ...plan, radius: R });
    const packet = canonical.gpuPacket(R), raw = packet.slice(packet[9]);
    const source = { width: FINE_SIZE, height: FINE_SIZE, heights: raw };
    const assets = await Promise.all([0, levelIndex].map(async levelIndex => {
      const encoded = await createReliefLodAsset(source, { levelIndex });
      const asset = await decodeReliefLodAsset(encoded.bytes, encoded);
      return { asset, render: await createFineReliefRenderLod(canonical, asset) };
    }));
    return { base, plan, canonical, packet, raw, assets };
  }));
}

// Independent four-corner weighted sum, not the production row-lerp sampler.
function interpolate(heights, width, height, u, v) {
  const x = u * (width - 1), y = v * (height - 1);
  const i = Math.min(width - 2, Math.floor(x)), j = Math.min(height - 2, Math.floor(y));
  let value = 0;
  for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
    value += heights[(j + dy) * width + i + dx]
      * (dx ? x - i : 1 - (x - i)) * (dy ? y - j : 1 - (y - j));
  }
  return value;
}
function oracle(f, east, south, heights, width, height) {
  const lat = 90 - f.plan.y * 5 - south, lon = f.plan.x * 5 - 180 + east;
  // Recover distances from actual input doubles, including longitude wrap rounding.
  east = wrap(lon + 180 - f.plan.x * 5);
  south = 90 - f.plan.y * 5 - lat;
  const ramp = d => { const t = Math.min(1, Math.max(0, 2 * d)); return t ** 2 + 2 * t ** 2 * (1 - t); };
  const weight = east >= 10 || south <= 0 || south >= 10 ? 0
    : ramp(Math.min(east, 10 - east)) * ramp(Math.min(south, 10 - south));
  const parent = f.base.sampleHeight(lat, lon);
  const u = (60 * east + .5) / 601, v = (60 * south + .5) / 601;
  const heightM = weight ? (1 - weight) * parent + weight * interpolate(heights, width, height, u, v) : parent;
  return { lat, lon, weight, u, v, height: heightM };
}

test('owned source snapshots contain actual raw F32 bytes, dimensions and defensive copies', async () => {
  for (const f of await setup()) {
    const s = fineReliefSourceSnapshot(f.canonical);
    assert.equal(s.base, f.base);
    for (const key of ['x', 'y']) assert.equal(s[key], f.plan[key]);
    assert.equal(s.radius, R);
    assert.equal(s.width, 602); assert.equal(s.height, 602);
    assert.deepEqual(s.heights, f.raw);
    assert.equal(s.parentMinimum, f.base.gpuPacket(R)[4]);
    assert.equal(s.parentMaximum, f.base.gpuPacket(R)[5]);
    assert.equal(s.minimum, f.raw.reduce((a, b) => Math.min(a, b), Infinity));
    assert.equal(s.maximum, f.raw.reduce((a, b) => Math.max(a, b), -Infinity));
    const bytes = Buffer.alloc(f.raw.length * 4);
    f.raw.forEach((n, i) => bytes.writeFloatLE(n, i * 4));
    for (const { asset, render } of f.assets) {
      assert.equal(asset.sourceGeneration, sha(bytes));
      assert.equal(render.sourceGeneration, sha(bytes));
      assert.equal(render.artifactSha256, asset.artifactSha256);
      assert.equal(render.levelIndex, asset.levelIndex);
      assert.equal(render.runtimeAdmitted, false);
      assert.equal(typeof render.model, 'string');
      assert.equal('gpuPacket' in render, false);
      assert.equal(Object.isFrozen(render), true);
    }
    s.heights.fill(NaN);
    assert.deepEqual(fineReliefSourceSnapshot(f.canonical).heights, f.raw);
    assert.deepEqual(f.canonical.gpuPacket(R), f.packet);
  }
});

test('dense core, blend edges/corners and tiny weights obey independent interpolation and local error bounds', async () => {
  for (const f of await setup()) {
    const { asset, render } = f.assets[1], heights = asset.heights, errors = asset.cellErrorBoundsM;
    const points = [];
    for (let y = 0; y <= 100; y++) for (let x = 0; x <= 100; x++) points.push([x / 10, y / 10]);
    const distances = [-1e-7, 0, 1e-12, 1e-9, 1e-6, .001, .01, .1, .249, .499999, .5, .500001];
    for (const d of distances) for (let i = 0; i <= 100; i++) {
      const t = i / 10;
      points.push([d, t], [10 - d, t], [t, d], [t, 10 - d]);
    }
    for (const a of distances) for (const b of distances) points.push([a, b], [10 - a, 10 - b]);
    let maxDifference = 0, tinyWeights = 0;
    for (const [east, south] of points) {
      const o = oracle(f, east, south, heights, asset.width, asset.height);
      const actual = render.sampleHeightWithBound(o.lat, o.lon);
      const canonicalHeight = f.canonical.sampleHeight(o.lat, o.lon);
      const rawOracle = oracle(f, east, south, f.raw, 602, 602);
      assert.ok(Math.abs(canonicalHeight - rawOracle.height) < 2e-9, 'independent raw half-cell oracle');
      assert.ok(Math.abs(actual.weight - o.weight) <= 1e-12, `weight at ${east},${south}`);
      assert.ok(Math.abs(actual.height - o.height) < 2e-9, `half-cell interpolation at ${east},${south}`);
      assert.equal(actual.height, render.sampleHeight(o.lat, o.lon));
      const difference = Math.abs(actual.height - canonicalHeight);
      assert.ok(difference <= actual.errorBoundM, `unbounded ${difference} > ${actual.errorBoundM} at ${east},${south}`);
      assert.ok(difference <= render.maximumCanonicalErrorM, 'whole-field residual also covers every sample');
      assert.ok(actual.errorBoundM <= render.maximumCanonicalErrorM, 'whole-field residual dominates local bounds');
      if (!o.weight) {
        assert.equal(actual.height, f.base.sampleHeight(o.lat, o.lon));
        assert.equal(actual.errorBoundM, 0);
      } else {
        const ix = Math.min(asset.width - 2, Math.floor(o.u * (asset.width - 1)));
        const iy = Math.min(asset.height - 2, Math.floor(o.v * (asset.height - 1)));
        const rawBound = errors[iy * (asset.width - 1) + ix] * o.weight;
        assert.ok(actual.errorBoundM >= rawBound - 1e-12);
        assert.ok(actual.errorBoundM <= rawBound + 1e-7, 'guard must not hide an unscaled/global bound');
        if (o.weight < 1e-12) tinyWeights++;
      }
      maxDifference = Math.max(maxDifference, difference);
      const exact = f.assets[0].render.sampleHeightWithBound(o.lat, o.lon);
      assert.ok(Object.is(exact.height, canonicalHeight), 'bounded L0 must be bit exact');
      assert.ok(Object.is(f.assets[0].render.sampleHeight(o.lat, o.lon), canonicalHeight), 'L0 must be bit exact');
      assert.equal(exact.errorBoundM, 0);
    }
    assert.ok(maxDifference > .01, 'fixture must exercise a genuine coarse residual');
    assert.ok(tinyWeights > 100);
    assert.deepEqual(f.canonical.gpuPacket(R), f.packet);
  }
});

test('world-wrap/dateline, outside support and invalid geography retain canonical contracts', async () => {
  for (const f of await setup()) for (const { render } of f.assets) {
    for (const [east, south] of [[.125, .25], [5, 5], [9.875, 9.75], [-1, 5], [11, 5], [5, -1]]) {
      const o = oracle(f, east, south, f.raw, 602, 602);
      const expected = render.sampleHeightWithBound(o.lat, o.lon);
      for (const turns of [-2, -1, 1, 2]) assert.deepEqual(render.sampleHeightWithBound(o.lat, o.lon + 360 * turns), expected);
    }
    for (const [lat, lon] of [[90, 0], [-90, 0]]) {
      assert.deepEqual(render.sampleHeightWithBound(lat, lon), { height: f.base.sampleHeight(lat, lon), errorBoundM: 0, weight: 0 });
    }
    for (const args of [[NaN, 0], [Infinity, 0], [91, 0], [-91, 0], [0, NaN], [0, Infinity]]) {
      assert.throws(() => render.sampleHeight(...args));
      assert.throws(() => render.sampleHeightWithBound(...args));
    }
  }
});

test('canonical/asset ownership and actual source identity reject impostors, proxies and clones', async () => {
  const [a, b] = await setup(), asset = a.assets[1].asset;
  for (const field of [null, a.base, { ...a.canonical }, new Proxy(a.canonical, {})]) {
    assert.throws(() => fineReliefSourceSnapshot(field));
    await assert.rejects(createFineReliefRenderLod(field, asset));
  }
  for (const impostor of [null, { ...asset }, new Proxy(asset, {}), structuredClone(asset)]) {
    await assert.rejects(createFineReliefRenderLod(a.canonical, impostor));
  }
  await assert.rejects(createFineReliefRenderLod(a.canonical, b.assets[1].asset), /source|generation/i);
  const small = await createReliefLodAsset({ width: 2, height: 2, heights: a.raw.slice(0, 4) });
  const decoded = await decodeReliefLodAsset(small.bytes, small);
  await assert.rejects(createFineReliefRenderLod(a.canonical, decoded), /dimensions/i);
  assert.deepEqual(a.canonical.gpuPacket(R), a.packet);
});
