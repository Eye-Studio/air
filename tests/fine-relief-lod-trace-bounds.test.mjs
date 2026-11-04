import test from 'node:test';
import assert from 'node:assert/strict';
import { createFineRelief, fineReliefPlan, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import { createFineReliefRenderLod, fineReliefLodTraceBounds, createFineReliefLodSamplingPacket }
  from '../engine/terrain/fine-relief-render-lod.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';

const R = 6371000, DEG = Math.PI / 180;
const wrap = n => n - 360 * Math.floor(n / 360);
const close = (a, b, relative = 2e-12) => assert.ok(Math.abs(a - b) <= relative * Math.max(1, Math.abs(b)), `${a} != ${b}`);
let fixtures;
const oracleHeights = new WeakMap();

async function fixture(lat, lon, constant = false, raised = false) {
  const plan = fineReliefPlan(lat, lon);
  const parentValues = Float32Array.from({ length: 72 * 36 }, (_, i) =>
    constant ? 0 : 200 + 120 * Math.sin(i % 72 / 5) + 90 * Math.cos(Math.floor(i / 72) / 3));
  // These remote extrema must affect the radial domain, not the local blend contrast.
  if (!constant) { parentValues[18 * 72 + 36] = -4000; parentValues[18 * 72 + 37] = 9000; }
  const base = decodeGlobalRelief(encodeGlobalRelief(72, 36, parentValues));
  const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
    values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, i) => {
      const gx = wrap((x * 300 + i % TILE_SIZE - 1) / 60) * 60;
      const gy = y * 300 + Math.floor(i / TILE_SIZE) - 1;
      return constant ? 8000 : (raised ? 3000 : -10500) + 700 * Math.sin(gx / 19) + 500 * Math.cos(gy / 13);
    }) }));
  const canonical = createFineRelief(base, tiles, { ...plan, radius: R });
  const packet = canonical.gpuPacket(R), raw = packet.slice(packet[9]);
  const views = [];
  for (const levelIndex of [0, 1, 5, 10]) {
    const encoded = await createReliefLodAsset({ width: FINE_SIZE, height: FINE_SIZE, heights: raw }, { levelIndex });
    const asset = await decodeReliefLodAsset(encoded.bytes, encoded);
    views.push({ asset, render: await createFineReliefRenderLod(canonical, asset) });
  }
  return { plan, base, canonical, packet, raw, views };
}

function setup() {
  return fixtures ??= (async () => {
    const result = [];
    for (const [lat, lon] of [[46.5, 9.5], [0, 179.5], [83, 40], [-83, -50]]) result.push(await fixture(lat, lon));
    result.push(await fixture(46.5, 9.5, false, true));
    result.push(await fixture(0, 179.5, true));
    return result;
  })();
}

// Four-corner interpolation and smoothstep composition, independent of production helpers.
function oracle(f, asset, lat, lon) {
  const east = wrap(lon + 180 - f.plan.x * 5), south = 90 - f.plan.y * 5 - lat;
  const ramp = distance => { const t = Math.min(1, Math.max(0, 2 * distance)); return 3 * t * t - 2 * t ** 3; };
  const weight = east >= 10 || south <= 0 || south >= 10 ? 0
    : ramp(Math.min(east, 10 - east)) * ramp(Math.min(south, 10 - south));
  const parent = f.base.sampleHeight(lat, lon);
  if (!weight) return parent;
  const px = (60 * east + .5) / 601 * (asset.width - 1);
  const py = (60 * south + .5) / 601 * (asset.height - 1);
  const x = Math.min(asset.width - 2, Math.floor(px)), y = Math.min(asset.height - 2, Math.floor(py));
  let heights = oracleHeights.get(asset);
  if (!heights) { heights = asset.heights; oracleHeights.set(asset, heights); }
  let fine = 0;
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    fine += heights[(y + j) * asset.width + x + i]
      * (i ? px - x : 1 - px + x) * (j ? py - y : 1 - py + y);
  }
  return (1 - weight) * parent + weight * fine;
}

function tangentSlope(field, lat, lon, radius, step = 1e-6) {
  const north = (field(lat + step, lon) - field(lat - step, lon)) / (2 * step * DEG * radius);
  const east = (field(lat, lon + step) - field(lat, lon - step))
    / (2 * step * DEG * radius * Math.cos(lat * DEG));
  return Math.hypot(north, east);
}

test('trace bounds are owned, frozen, cached, identity-bearing CPU engineering results', async () => {
  for (const f of await setup()) for (const { render, asset } of f.views) {
    const before = createFineReliefLodSamplingPacket(render).words;
    const bound = fineReliefLodTraceBounds(render);
    assert.equal(bound, fineReliefLodTraceBounds(render));
    assert.ok(Object.isFrozen(bound)); assert.ok(Object.isFrozen(bound.geography));
    assert.equal(bound.model, 'fine-relief-lod-trace-bound-cpu-v1');
    assert.equal(bound.runtimeAdmitted, false); assert.equal(bound.gpuErrorCertified, false);
    for (const key of ['sourceGeneration', 'canonicalPacketSha256', 'artifactSha256', 'geography', 'levelIndex']) {
      assert.equal(bound[key], render[key]);
    }
    assert.equal(bound.levelIndex, asset.levelIndex);
    for (const clone of [null, {}, { ...render }, new Proxy(render, {}), structuredClone({ ...bound })]) {
      assert.throws(() => fineReliefLodTraceBounds(clone), /Owned/);
    }
    assert.throws(() => { bound.minimumRadiusM = 1; }, TypeError);
    asset.heights.fill(9999);
    assert.equal(fineReliefLodTraceBounds(render), bound);
    assert.deepEqual(createFineReliefLodSamplingPacket(render).words, before);
    assert.equal(before[0], 5);
    for (const i of [1, 4, 5, 6]) assert.equal(before[i], 0);
    assert.deepEqual(f.canonical.gpuPacket(R), f.packet);
  }
});

test('actual level extrema, whole-global parent and mixed-inner parent rescaling determine the bound', async () => {
  for (const f of (await setup()).slice(0, 4)) {
    const parent = f.base.gpuPacket(R);
    let differentLevelExtrema = false;
    for (const { asset, render } of f.views) {
      const b = fineReliefLodTraceBounds(render), heights = asset.heights;
      let lo = Infinity, hi = -Infinity, dx = 0, dy = 0;
      heights.forEach((v, i) => {
        lo = Math.min(lo, v); hi = Math.max(hi, v);
        if (i % asset.width) dx = Math.max(dx, Math.abs(v - heights[i - 1]));
        if (i >= asset.width) dy = Math.max(dy, Math.abs(v - heights[i - asset.width]));
      });
      const min = Math.min(parent[4], lo), max = Math.max(parent[5], hi);
      assert.ok(b.minimumHeightM <= min && b.minimumHeightM > min - 1e-6);
      assert.ok(b.maximumHeightM >= max && b.maximumHeightM < max + 1e-6);
      assert.equal(b.minimumRadiusM, R + b.minimumHeightM);
      assert.ok(lo < parent[4], 'fixture needs a fine valley below the parent minimum');
      const oldParentSlope = Math.sqrt(parent[6] ** 2 - 1);
      const requiredParentSlope = oldParentSlope * (R + parent[4]) / b.minimumRadiusM;
      assert.ok(b.parentSlopeUpperBound >= requiredParentSlope);
      close(b.parentSlopeUpperBound, requiredParentSlope);
      assert.ok(b.parentSlopeUpperBound > oldParentSlope * 1.0001, 'unrescaled canonical parent slope is insufficient');
      const maxLat = Math.max(Math.abs(90 - 5 * f.plan.y), Math.abs(80 - 5 * f.plan.y));
      const fineSlope = Math.hypot(dx / Math.cos(maxLat * DEG), dy)
        * (60 * (asset.width - 1) / 601) / DEG / b.minimumRadiusM;
      close(b.fineSlopeUpperBound, fineSlope);
      close(b.tangentSlopeUpperBound, Math.max(b.parentSlopeUpperBound, b.fineSlopeUpperBound) + b.blendSlopeUpperBound);
      close(b.fieldLipschitzUpperBound, Math.hypot(1, b.tangentSlopeUpperBound));
      if (asset.levelIndex === 10) differentLevelExtrema = lo > f.packet[4] + 1;
    }
    assert.ok(differentLevelExtrema, 'coarsest actual extrema must differ from canonical raw extrema');
    assert.ok(fineReliefLodTraceBounds(f.views[3].render).fieldLipschitzUpperBound < f.packet[6], 'must not inherit canonical L');
  }
});

test('a remote parent valley remains in the global radial domain even when all fine heights are positive', async () => {
  const f = (await setup()).at(-2);
  for (const { asset, render } of f.views) {
    assert.ok(asset.heights.every(h => h > 0));
    const b = fineReliefLodTraceBounds(render);
    assert.ok(b.minimumHeightM <= -4000 && b.minimumHeightM > -4000 - 1e-6);
    assert.ok(b.blendParentMinimumHeightM > -1000, 'local blend range must not replace global minimum');
    assert.ok(b.minimumRadiusM <= R - 4000);
  }
});

test('dense independent physical-radian derivatives cover blends, seams, dateline, high latitudes and global parent', async () => {
  for (const f of await setup()) for (const { asset, render } of f.views) {
    const b = fineReliefLodTraceBounds(render), field = (lat, lon) => oracle(f, asset, lat, lon);
    const points = [];
    for (let j = 0; j <= 28; j++) for (let i = 0; i <= 28; i++) points.push([i * 10 / 28, j * 10 / 28]);
    for (const d of [-1e-4, 0, 1e-4, .01, .125, .25, .4999, .5, .5001]) {
      for (const t of [.125, .25, .49, 5, 9.75]) points.push([d, t], [10 - d, t], [t, d], [t, 10 - d]);
    }
    for (const [east, south] of points) {
      const lat = 90 - f.plan.y * 5 - south, lon = f.plan.x * 5 - 180 + east;
      close(render.sampleHeight(lat, lon), field(lat, lon), 1e-11);
      const slope = tangentSlope(field, lat, lon, b.minimumRadiusM);
      assert.ok(slope <= b.tangentSlopeUpperBound + 2e-7, `L${asset.levelIndex} at ${lat},${lon}: ${slope}`);
      assert.ok(Math.hypot(1, slope) <= b.fieldLipschitzUpperBound + 2e-7);
      const h = field(lat, lon);
      assert.ok(h >= b.minimumHeightM && h <= b.maximumHeightM);
      if (east >= 0 && east <= 10 && south >= 0 && south <= 10) {
        const p = f.base.sampleHeight(lat, lon);
        assert.ok(p >= b.blendParentMinimumHeightM && p <= b.blendParentMaximumHeightM);
      }
    }
    for (const lat of [-89.99, -60, 0, 60, 89.99]) for (const lon of [-180, -179.9999, 0, 179.9999, 180]) {
      assert.ok(tangentSlope(field, lat, lon, b.minimumRadiusM) <= b.tangentSlopeUpperBound + 2e-7);
    }
    assert.deepEqual(f.canonical.gpuPacket(R), f.packet);
  }
});

test('blend product derivative is required even with zero fine derivatives; remote peaks stay out of local contrast', async () => {
  const all = await setup(), constant = all.at(-1);
  for (const { asset, render } of constant.views) {
    const b = fineReliefLodTraceBounds(render);
    assert.equal(b.fineSlopeUpperBound, 0);
    const lat = 90 - constant.plan.y * 5 - .25, lon = constant.plan.x * 5 - 180 + .25;
    const slope = tangentSlope((p, l) => oracle(constant, asset, p, l), lat, lon, b.minimumRadiusM);
    const analytic = 12000 / DEG / b.minimumRadiusM * Math.hypot(1, 1 / Math.cos(lat * DEG));
    close(slope, analytic, 1e-8);
    assert.ok(slope > 5 * b.parentSlopeUpperBound, 'omitting the blend product term must fail');
    assert.ok(slope <= b.blendSlopeUpperBound);
  }
  for (const f of all.slice(0, 4)) for (const { render } of f.views) {
    const b = fineReliefLodTraceBounds(render);
    assert.equal(b.parentRangeScope, 'local-support');
    assert.ok(b.parentRangeSupportCells > 0 && b.parentRangeSupportCells <= 4096);
    assert.ok(b.maximumHeightM >= 9000, 'remote global maximum belongs to radial domain');
    assert.ok(b.blendParentMaximumHeightM < 1000, 'remote peak must not inflate blend contrast');
    assert.ok(b.blendParentMinimumHeightM > -1000);
  }
});

test('f32 bound is the least representable float not below the padded F64 bound', async () => {
  let roundedDown = 0, roundedUp = 0;
  for (const f of await setup()) for (const { render } of f.views) {
    const b = fineReliefLodTraceBounds(render), value = b.fieldLipschitzF32UpperBound;
    assert.equal(Math.fround(value), value);
    assert.ok(value >= b.fieldLipschitzUpperBound);
    const bits = new Uint32Array(new Float32Array([value]).buffer);
    bits[0]--;
    assert.ok(new Float32Array(bits.buffer)[0] < b.fieldLipschitzUpperBound, 'must not add an unnecessary extra ULP');
    if (Math.fround(b.fieldLipschitzUpperBound) < b.fieldLipschitzUpperBound) roundedDown++;
    else roundedUp++;
  }
  assert.ok(roundedDown > 0 && roundedUp > 0, 'exercise both nearest-rounding directions');
});
