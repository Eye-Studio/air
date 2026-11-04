import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createFineRelief, fineReliefPlan, fineReliefSourceSnapshot, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import { createFineReliefRenderLod, fineReliefLodCellBounds } from '../engine/terrain/fine-relief-render-lod.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';

const R = 6371000;
const hash = array => createHash('sha256').update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength)).digest('hex');
let fixtures;
function setup() {
  return fixtures ??= (async () => {
    const result = [];
    for (const [lat, lon, levelIndex, parentSign] of [[46.5, 9.5, 5, 1], [0, 179.5, 10, -1]]) {
      const plan = fineReliefPlan(lat, lon);
      const base = decodeGlobalRelief(encodeGlobalRelief(64, 32,
        Float32Array.from({ length: 2048 }, (_, i) => parentSign * (8000 + 900 * Math.sin(i / 7)))));
      const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
        values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) => {
          const gx = ((x * 300 + n % TILE_SIZE - 1) % 21600 + 21600) % 21600;
          const gy = y * 300 + Math.floor(n / TILE_SIZE) - 1;
          return 1500 + 400 * Math.sin(gx / 23) + 300 * Math.cos(gy / 17);
        }) }));
      const canonical = createFineRelief(base, tiles, { ...plan, radius: R });
      const packet = canonical.gpuPacket(R);
      const raw = fineReliefSourceSnapshot(canonical).heights;
      const encoded = await createReliefLodAsset({ width: FINE_SIZE, height: FINE_SIZE, heights: raw }, { levelIndex });
      const asset = await decodeReliefLodAsset(encoded.bytes, encoded);
      const render = await createFineReliefRenderLod(canonical, asset);
      const assetSnapshot = { heights: asset.heights, errors: asset.cellErrorBoundsM, ranges: asset.cellHeightBoundsM };
      result.push({ plan, base, canonical, packet, raw, asset, render, assetSnapshot, parentSign });
    }
    return result;
  })();
}

const degrees = u => (u * 601 - 0.5) / 60;
function axisPoints(cell, cells) {
  const lo = cell / cells, hi = (cell + 1) / cells;
  const points = new Set([lo, hi]);
  for (let i = 1; i < 12; i++) points.add(lo + (hi - lo) * i / 12);
  for (let i = 0; i <= 601; i++) {
    const u = i / 601;
    if (u >= lo && u <= hi) points.add(u);
  }
  for (const d of [0, 0.5, 9.5, 10]) for (const delta of [-1e-12, 0, 1e-12]) {
    const u = (60 * (d + delta) + 0.5) / 601;
    if (u >= lo && u <= hi) points.add(u);
  }
  return [...points];
}

function weightOracle(f, lat, lon) {
  const east = ((lon + 180 - f.plan.x * 5) % 360 + 360) % 360;
  const south = 90 - f.plan.y * 5 - lat;
  const ramp = d => {
    const t = Math.max(0, Math.min(1, 2 * d));
    return t * t * (3 - 2 * t);
  };
  return east >= 10 || south <= 0 || south >= 10 ? 0
    : ramp(Math.min(east, 10 - east)) * ramp(Math.min(south, 10 - south));
}

test('owned cell certificate has finite F64 envelopes, identity and bounded parent-query accounting', async () => {
  for (const f of await setup()) {
    const c = fineReliefLodCellBounds(f.render), count = (f.asset.width - 1) * (f.asset.height - 1);
    assert.ok(Object.isFrozen(c));
    assert.equal(fineReliefLodCellBounds(f.render), c);
    for (const key of ['width', 'height', 'levelIndex', 'sourceGeneration']) assert.equal(c[key], f.asset[key]);
    assert.equal(c.sourceGeneration, hash(f.raw));
    assert.equal(c.canonicalPacketSha256, hash(f.packet));
    assert.equal(c.canonicalPacketSha256, f.render.canonicalPacketSha256);
    assert.ok(c.coordinateGuardDeg > 0 && c.coordinateGuardDeg < 1e-8);
    assert.equal(c.blendRoundoffM, f.render.blendRoundoffM);
    assert.ok(c.blendRoundoffM > 0 && c.blendRoundoffM < 1e-7);
    assert.ok(Number.isInteger(c.parentQueries) && c.parentQueries > 0 && c.parentQueries <= count);
    assert.equal(c.globalFallbacks, 0, 'small parent grids must permit local queries');
    const errors = c.cellErrorBoundsM, ranges = c.cellHeightBoundsM, weights = c.cellWeightBounds;
    for (const array of [errors, ranges, weights]) assert.ok(array instanceof Float64Array);
    assert.equal(errors.length, count);
    assert.equal(ranges.length, 2 * count);
    assert.equal(weights.length, 2 * count);
    for (let i = 0; i < count; i++) {
      assert.ok(Number.isFinite(errors[i]) && errors[i] >= 0);
      assert.ok(Number.isFinite(ranges[2 * i]) && Number.isFinite(ranges[2 * i + 1]));
      assert.ok(ranges[2 * i] <= ranges[2 * i + 1]);
      assert.ok(weights[2 * i] >= 0 && weights[2 * i] <= weights[2 * i + 1] && weights[2 * i + 1] <= 1);
    }
  }
});

test('closed coarse cells enclose both blended heights, differences and smoothstep weights densely', async () => {
  // Direct F64 sampling is regression evidence, not a formal interval proof.
  for (const f of await setup()) {
    const c = fineReliefLodCellBounds(f.render), nx = c.width - 1, ny = c.height - 1;
    const errors = c.cellErrorBoundsM, ranges = c.cellHeightBoundsM, weights = c.cellWeightBounds;
    const xs = Array.from({ length: nx }, (_, x) => axisPoints(x, nx));
    const ys = Array.from({ length: ny }, (_, y) => axisPoints(y, ny));
    let maxDifference = 0, parentOutsideRaw = 0, wrapped = 0, core = 0, blend = 0, exterior = 0;
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const at = y * nx + x, low = ranges[2 * at], high = ranges[2 * at + 1];
      for (const v of ys[y]) for (const u of xs[x]) {
        const lat = 90 - f.plan.y * 5 - degrees(v), lon = f.plan.x * 5 - 180 + degrees(u);
        const actual = f.render.sampleHeightWithBound(lat, lon);
        const original = f.canonical.sampleHeight(lat, lon);
        const difference = Math.abs(actual.height - original);
        const context = `L${c.levelIndex} cell ${x},${y} uv ${u},${v}`;
        assert.ok(original >= low && original <= high, `canonical height ${original} outside ${low},${high}: ${context}`);
        assert.ok(actual.height >= low && actual.height <= high, `coarse height ${actual.height} outside ${low},${high}: ${context}`);
        assert.ok(difference <= errors[at], `difference ${difference} exceeds ${errors[at]}: ${context}`);
        assert.ok(difference <= actual.errorBoundM, `direct point error: ${context}`);
        assert.ok(actual.weight >= weights[2 * at] && actual.weight <= weights[2 * at + 1], `weight: ${context}`);
        assert.equal(actual.weight, weightOracle(f, lat, lon));
        maxDifference = Math.max(maxDifference, difference);
        if (actual.weight === 0) {
          exterior++;
          assert.equal(actual.height, f.base.sampleHeight(lat, lon));
          if (actual.height < 800 || actual.height > 2200) parentOutsideRaw++;
        } else if (actual.weight === 1) core++;
        else blend++;
        if (lon > 180 && (u === x / nx || u === (x + 1) / nx) && (v === y / ny || v === (y + 1) / ny)) {
          const shifted = f.render.sampleHeightWithBound(lat, lon - 360);
          const shiftedOriginal = f.canonical.sampleHeight(lat, lon - 360);
          assert.ok(shifted.height >= low && shifted.height <= high);
          assert.ok(shiftedOriginal >= low && shiftedOriginal <= high);
          assert.ok(Math.abs(shifted.height - shiftedOriginal) <= errors[at]);
          assert.ok(shifted.weight >= weights[2 * at] && shifted.weight <= weights[2 * at + 1]);
          wrapped++;
        }
      }
    }
    assert.ok(maxDifference > 10, 'must exercise a genuinely lossy coarse field');
    assert.ok(core > 0 && blend > 0 && exterior > 0);
    assert.ok(parentOutsideRaw > 0, 'parent heights must escape the entire fine raw range');
    if (f.plan.x === 71) assert.ok(wrapped > 0, 'dateline fixture must actually cross the seam');
    if (c.levelIndex === 5) {
      const at = Math.floor(ny / 2) * nx + Math.floor(nx / 2);
      assert.ok(ranges[2 * at] > 700 && ranges[2 * at + 1] < 2300, 'core cells must not use vacuous global-parent envelopes');
      assert.equal(weights[2 * at], 1);
      assert.equal(weights[2 * at + 1], 1);
    }
  }
});

test('certificate getters are defensive snapshots and preparation preserves canonical and asset bytes', async () => {
  for (const f of await setup()) {
    const c = fineReliefLodCellBounds(f.render);
    for (const key of ['cellErrorBoundsM', 'cellHeightBoundsM', 'cellWeightBounds']) {
      const expected = c[key], leaked = c[key];
      assert.notEqual(leaked, expected);
      leaked.fill(NaN);
      assert.deepEqual(c[key], expected);
      assert.throws(() => { c[key] = leaked; }, TypeError);
    }
    assert.throws(() => { c.width = 99; }, TypeError);
    assert.deepEqual(f.canonical.gpuPacket(R), f.packet);
    assert.deepEqual(fineReliefSourceSnapshot(f.canonical).heights, f.raw);
    assert.deepEqual(f.asset.heights, f.assetSnapshot.heights);
    assert.deepEqual(f.asset.cellErrorBoundsM, f.assetSnapshot.errors);
    assert.deepEqual(f.asset.cellHeightBoundsM, f.assetSnapshot.ranges);
    assert.equal(fineReliefLodCellBounds(f.render), c);
  }
});

test('certificate admission rejects clones, proxies, certificates and non-render fields', async () => {
  const [f] = await setup();
  for (const value of [undefined, null, {}, f.canonical, f.base, f.asset, fineReliefLodCellBounds(f.render),
    { ...f.render }, Object.freeze({ ...f.render }), Object.create(f.render), new Proxy(f.render, {})]) {
    assert.throws(() => fineReliefLodCellBounds(value), TypeError);
  }
});
