import test from 'node:test';
import assert from 'node:assert/strict';
import { createFineRelief, fineReliefPlan, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import * as lod from '../engine/terrain/fine-relief-render-lod.mjs';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createReliefLodAsset, decodeReliefLodAsset } from '../engine/terrain/relief-lod-asset.mjs';

const R = 6371000, DEG = Math.PI / 180, f32 = Math.fround;
const gamma = n => n * 2 ** -23 / (1 - n * 2 ** -23);
const wrap = x => ((x % 360) + 360) % 360;
const close = (a, b) => assert.ok(Math.abs(a - b) <= 2e-12 * Math.max(1, Math.abs(b)), `${a} != ${b}`);
let fixtures;

function budget(render, options) {
  assert.equal(typeof lod.fineReliefLodSamplingBudget, 'function', 'coordinator sampling-budget API required');
  return lod.fineReliefLodSamplingBudget(render, options);
}

async function setup() {
  return fixtures ??= (async () => {
    const result = [];
    for (const [lat, lon, flat] of [[46.5, 9.5, false], [0, 179.5, false], [83, 40, false], [-83, -50, true]]) {
      const plan = fineReliefPlan(lat, lon);
      const parent = Float32Array.from({ length: 72 * 36 }, (_, i) => flat ? 1234.5
        : 250 + 120 * Math.sin(i % 72 / 5) + 90 * Math.cos(Math.floor(i / 72) / 3));
      const base = decodeGlobalRelief(encodeGlobalRelief(72, 36, parent));
      const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({ x, y, northPole: 0, southPole: 0,
        values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, i) => flat ? 1234.5
          : -3500 + 700 * Math.sin(wrap((x * 300 + i % TILE_SIZE - 1) / 60) * 60 / 19)
            + 500 * Math.cos((y * 300 + Math.floor(i / TILE_SIZE) - 1) / 13)) }));
      const canonical = createFineRelief(base, tiles, { ...plan, radius: R });
      const original = canonical.gpuPacket(R), raw = original.slice(original[9]);
      for (const levelIndex of [0, 1, 5, 10]) {
        const encoded = await createReliefLodAsset({ width: FINE_SIZE, height: FINE_SIZE, heights: raw }, { levelIndex });
        const asset = await decodeReliefLodAsset(encoded.bytes, encoded);
        const render = await lod.createFineReliefRenderLod(canonical, asset);
        result.push({ plan, base, canonical, original, asset, render, flat,
          packet: lod.createFineReliefLodSamplingPacket(render).words });
      }
    }
    return result;
  })();
}

test('sampling budget rejects foreign views and requires explicit finite degree errors in [0,1]', async () => {
  const { render } = (await setup())[0], valid = { latitudeErrorDeg: 0, longitudeErrorDeg: 0 };
  for (const foreign of [null, undefined, {}, { ...render }, new Proxy(render, {})]) {
    assert.throws(() => budget(foreign, valid), /Owned/);
  }
  for (const options of [undefined, null, {}, { latitudeErrorDeg: 0 }, { longitudeErrorDeg: 0 },
    { latitudeErrorM: 0, longitudeErrorM: 0 }]) assert.throws(() => budget(render, options));
  for (const key of Object.keys(valid)) for (const value of [NaN, Infinity, -Infinity, -1e-20, 1.0000000001,
    '0', null, undefined, false, new Number(0)]) {
    assert.throws(() => budget(render, { ...valid, [key]: value }), undefined, `${key}: ${String(value)}`);
  }
  for (const value of [0, Number.MIN_VALUE, .5, 1]) {
    const b = budget(render, { latitudeErrorDeg: value, longitudeErrorDeg: value });
    assert.equal(b.latitudeErrorDeg, value); assert.equal(b.longitudeErrorDeg, value);
  }
});

test('frozen engineering metadata preserves source identity without admitting packets or runtime', async () => {
  for (const f of await setup()) {
    const options = { latitudeErrorDeg: 1e-5, longitudeErrorDeg: 2e-5 };
    const b = budget(f.render, options);
    assert.ok(Object.isFrozen(b)); assert.ok(Object.isFrozen(b.geography));
    assert.equal(b.model, 'fine-relief-lod-sampling-budget-engineering-v1');
    assert.equal(b.scope, 'normalized-f32-geographic-height-sampler');
    assert.equal(b.runtimeAdmitted, false); assert.equal(b.gpuErrorCertified, false);
    for (const key of ['sourceGeneration', 'canonicalPacketSha256', 'artifactSha256', 'geography', 'levelIndex']) {
      assert.equal(b[key], f.render[key]);
    }
    options.latitudeErrorDeg = 1;
    assert.equal(b.latitudeErrorDeg, 1e-5);
    assert.throws(() => { b.heightErrorBudgetM = 0; }, TypeError);
    assert.throws(() => { b.geography.radius = 1; }, TypeError);
    assert.deepEqual(lod.createFineReliefLodSamplingPacket(f.render).words, f.packet);
    assert.deepEqual(f.canonical.gpuPacket(R), f.original);
    assert.equal(f.packet[0], 5);
    for (const index of [1, 4, 5, 6]) assert.equal(f.packet[index], 0);
  }
});

test('numeric budget uses actual-level trace slopes, explicit degree conversion and outward F64 guard', async () => {
  const totals = [];
  for (const f of await setup()) {
    const t = lod.fineReliefLodTraceBounds(f.render);
    const input = { latitudeErrorDeg: .000123, longitudeErrorDeg: .000456 };
    const b = budget(f.render, input);
    const lat = input.latitudeErrorDeg + gamma(32) * 180;
    const lon = input.longitudeErrorDeg + gamma(32) * 720;
    const coordinate = t.tangentSlopeUpperBound * t.minimumRadiusM * (lat + lon) * DEG;
    const arithmetic = gamma(64) * 4 * Math.max(1, Math.abs(t.minimumHeightM), Math.abs(t.maximumHeightM)) + 2 ** -126;
    close(b.coordinateLatitudeErrorDeg, lat); close(b.coordinateLongitudeErrorDeg, lon);
    close(b.coordinateHeightErrorM, coordinate); close(b.arithmeticHeightErrorM, arithmetic);
    assert.ok(b.heightErrorBudgetM >= b.coordinateHeightErrorM + b.arithmeticHeightErrorM);
    assert.ok(b.heightErrorBudgetM > 0);
    close(b.heightErrorBudgetM, coordinate + arithmetic);
    for (const key of ['coordinateLatitudeErrorDeg', 'coordinateLongitudeErrorDeg', 'coordinateHeightErrorM',
      'arithmeticHeightErrorM', 'heightErrorBudgetM']) assert.ok(Number.isFinite(b[key]) && b[key] >= 0, key);
    totals.push(b.heightErrorBudgetM);
  }
  assert.ok(Math.abs(totals[0] - totals[3]) > 1, 'must not reuse canonical or another LOD slope');
});

test('additional latitude and longitude errors contribute linearly in degrees, not metres', async () => {
  for (const { render } of await setup()) {
    const zero = budget(render, { latitudeErrorDeg: 0, longitudeErrorDeg: 0 });
    const a = budget(render, { latitudeErrorDeg: .125, longitudeErrorDeg: 0 });
    const b = budget(render, { latitudeErrorDeg: 0, longitudeErrorDeg: .125 });
    const both = budget(render, { latitudeErrorDeg: .25, longitudeErrorDeg: .125 });
    const t = lod.fineReliefLodTraceBounds(render), delta = t.tangentSlopeUpperBound * t.minimumRadiusM * .125 * DEG;
    close(a.coordinateHeightErrorM - zero.coordinateHeightErrorM, delta);
    close(b.coordinateHeightErrorM - zero.coordinateHeightErrorM, delta);
    close(both.coordinateHeightErrorM - zero.coordinateHeightErrorM, 3 * delta);
    assert.equal(a.arithmeticHeightErrorM, zero.arithmeticHeightErrorM);
    assert.ok(both.heightErrorBudgetM >= a.heightErrorBudgetM);
  }
});

// One explicit nearest-F32 evaluation profile, NOT all WGSL 15.7 implementations.
// No division-ULP, reassociation, mix/smoothstep or global GPU certification follows.
function sampleF32(f, latitude, longitude) {
  const add = (a, b) => f32(a + b), sub = (a, b) => f32(a - b);
  const mul = (a, b) => f32(a * b), div = (a, b) => f32(a / b);
  const mix = (a, b, t) => add(mul(a, sub(1, t)), mul(b, t));
  const p = f.packet, lat = f32(latitude), lon = f32(longitude), w = p[2], h = p[3];
  let lonN = add(lon, 180);
  lonN = sub(lonN, mul(360, Math.floor(div(lonN, 360))));
  if (lonN < 0) lonN = add(lonN, 360);
  const px = sub(mul(div(lonN, 360), w), .5);
  const rawY = sub(mul(div(sub(90, lat), 180), h), .5);
  const py = Math.max(0, Math.min(h - 1, rawY));
  const ix = Math.floor(px), iy = Math.floor(py), fx = sub(px, ix), fy = sub(py, iy);
  const read = (x, y) => p[16 + y * w + ((x % w + w) % w)];
  const row = y => mix(read(ix, y), read(ix + 1, y), fx);
  let parent;
  if (rawY < 0) parent = add(p[7], mul(mul(sub(row(0), p[7]), add(rawY, .5)), 2));
  else if (rawY > h - 1) parent = add(p[8], mul(mul(sub(row(h - 1), p[8]), sub(h - .5, rawY)), 2));
  else parent = mix(row(iy), row(Math.min(h - 1, iy + 1)), fy);
  let east = sub(add(lon, 180), mul(p[11], 5));
  east = sub(east, mul(360, Math.floor(div(east, 360))));
  const south = sub(sub(90, mul(p[12], 5)), lat);
  if (east <= 0 || east >= 10 || south <= 0 || south >= 10) return parent;
  const ramp = x => { const t = Math.min(1, Math.max(0, div(x, .5))); return mul(mul(t, t), sub(3, mul(2, t))); };
  const weight = mul(ramp(Math.min(east, sub(10, east))), ramp(Math.min(south, sub(10, south))));
  const size = p[10], d = p[15];
  const cell = x => p[d + 4] === 0 ? add(mul(x, 60), .5)
    : mul(div(add(mul(x, 60), .5), 601), size - 1);
  const cx = cell(east), cy = cell(south), x = Math.min(size - 2, Math.floor(cx)), y = Math.min(size - 2, Math.floor(cy));
  const at = p[9] + y * size + x, tx = sub(cx, x), ty = sub(cy, y);
  return mix(parent, mix(mix(p[at], p[at + 1], tx), mix(p[at + size], p[at + size + 1], tx), ty), weight);
}

test('engineering envelope contains actual synthetic nearest-F32 sampling and bounded input perturbations', async () => {
  let checks = 0, changed = 0;
  for (const f of await setup()) {
    for (const error of [0, 2e-5, .01]) {
      const allowance = budget(f.render, { latitudeErrorDeg: error, longitudeErrorDeg: error });
      const points = [];
      for (const east of [-.001, 0, .0001, .125, .25, .49999, .5, 3.14159, 9.75, 9.9999, 10, 10.001]) {
        for (const south of [.0001, .25, .5, 4.34567, 9.75, 9.9999]) {
          points.push([90 - f.plan.y * 5 - south, wrap(f.plan.x * 5 + east) - 180]);
        }
      }
      points.push([89.99, -179.9999], [-89.99, 179.9999], [0, -180], [0, 180]);
      for (const [lat, lon] of points) for (const sign of [-1, 1]) {
        const shiftedLat = Math.max(-90, Math.min(90, lat + sign * error));
        const shiftedLon = wrap(lon + sign * error + 180) - 180;
        const actual = sampleF32(f, shiftedLat, shiftedLon), ideal = f.render.sampleHeight(lat, lon);
        const difference = Math.abs(actual - ideal);
        assert.ok(Number.isFinite(actual));
        assert.ok(difference <= allowance.heightErrorBudgetM,
          `L${f.asset.levelIndex} ${lat},${lon} input=${error}: ${difference} > ${allowance.heightErrorBudgetM}`);
        if (difference > 1e-7) changed++;
        checks++;
      }
    }
  }
  assert.ok(checks >= 7000); assert.ok(changed > 100, 'nontrivial rounded arithmetic must execute');
});
