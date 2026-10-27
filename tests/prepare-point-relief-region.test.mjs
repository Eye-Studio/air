import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preparePointReliefRegion } from '../tools/prepare-point-relief-region.mjs';
import { pointReliefPlan } from '../engine/terrain/point-relief-demand.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';

const wrap = n => ((n % 360) + 540) % 360 - 180;
function widthAt(south) {
  const lat = Math.abs(south + .5);
  return lat < 50 ? 3600 : lat < 60 ? 2400 : lat < 70 ? 1800 : lat < 80 ? 1200 : 720;
}
function fixture(options = {}) {
  const sources = [];
  let reading = false;
  return { sources, async openSource(address, { signal }) {
    signal.throwIfAborted();
    if (options.missing && sources.length) throw Error('missing neighbor');
    const width = widthAt(address.south);
    const record = { address, reads: 0, closed: false };
    sources.push(record);
    return {
      geometry: { origin: [address.west, address.south + 1], resolution: [1 / width, -1 / 3600],
        sourceWidth: width, sourceHeight: 3600, nodata: -32767, ...options.geometry },
      async readWindow(w) {
        assert.equal(reading, false, 'sequential reads'); reading = true;
        record.reads++; record.window = [...w];
        try {
          assert.ok(w[0] >= 0 && w[2] <= width && w[1] >= 0 && w[3] <= 3600);
          options.onRead?.(); signal.throwIfAborted();
          const raster = new Float32Array((w[2] - w[0]) * (w[3] - w[1]));
          let i = 0;
          for (let y = w[1]; y < w[3]; y++) for (let x = w[0]; x < w[2]; x++) {
            const lat = address.south + 1 - y / 3600;
            const lon = options.dateLine ? wrap(address.west + x / width + 180) : address.west + x / width;
            raster[i++] = 100 + lat * 2 + lon * 3 + (options.rowPattern ? (y % 2) * 10 + address.south / 8 : 0)
              + (options.roughLongitude ? (x % 5) * 7 : 0);
          }
          if (options.nodata) raster[0] = -32767;
          if (options.invalid !== undefined) raster[0] = options.invalid;
          return options.truncated ? raster.subarray(1) : raster;
        } finally { reading = false; }
      },
      stats: () => ({ etag: options.etag === undefined ? '"fixture-v1"' : options.etag,
        transferred: options.bytes || (record.reads ? options.readBytes || 0 : 0),
        requests: options.requests || 0, cachedBytes: Math.random() }),
      async close() { record.closed = true; if (options.closeFailure) throw Error('close failure'); },
    };
  } };
}
async function temporary(run) {
  const root = await mkdtemp(join(tmpdir(), 'point-region-'));
  try { await run(root); } finally { await rm(root, { recursive: true, force: true }); }
}
function closed(f) { assert.ok(f.sources.every(s => s.closed)); }

for (const [latitude, longitude, dateLine] of [[23, 0, false], [0, 0, false], [-23, -1, false],
  [23, 179.99, true], [23, -179.99, true],
  ...[50, 60, 70, 80, -50, -60, -70, -80].map(lat => [lat, .99, false])]) {
  test(`geographic point mosaic ${latitude}/${longitude}`, () => temporary(async root => {
    const plan = pointReliefPlan(latitude, longitude), f = fixture({ dateLine });
    const receipt = await preparePointReliefRegion(plan, root, f);
    closed(f);
    assert.ok(f.sources.length >= 2 && f.sources.length <= 8);
    assert.ok(f.sources.every(s => s.reads === 1));
    assert.equal(receipt.status, 'complete-point-region');
    assert.equal(receipt.source.publicationRequiresAttributionReview, true);
    assert.equal(receipt.source.release, 'AWS Copernicus DEM2021');
    assert.ok(receipt.origin[0] >= -180 && receipt.origin[0] < 180);
    assert.deepEqual(receipt.step, [1 / 3600, -1 / 3600]);
    const period = 360 * 3600;
    const firstColumn = (Math.round((plan.longitude + 180) * 3600) - 256 + period) % period;
    assert.deepEqual(receipt.origin, [firstColumn / 3600 - 180,
      90 - (Math.round((90 - plan.latitude) * 3600) - 256) / 3600], 'globally snapped center');
    assert.ok(Math.abs((receipt.origin[0] + 180) * 3600 - Math.round((receipt.origin[0] + 180) * 3600)) < 1e-7);
    assert.ok(Math.abs((90 - receipt.origin[1]) * 3600 - Math.round((90 - receipt.origin[1]) * 3600)) < 1e-7);
    for (const s of receipt.source.sources) {
      assert.deepEqual(s.nativeStep, [1 / s.sourceWidth, -1 / 3600]);
      assert.equal(s.sourceHeight, 3600);
    }
    const bytes = await readFile(join(root, plan.file));
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let y = 0; y < 513; y++) for (let x = 0; x < 513; x++) {
      const lat = receipt.origin[1] - y / 3600;
      const lon = dateLine ? wrap(receipt.origin[0] + x * receipt.step[0] + 180)
        : wrap(receipt.origin[0] + x * receipt.step[0]);
      assert.ok(Math.abs(data.getFloat32((y * 513 + x) * 4, true) - (100 + lat * 2 + lon * 3)) < .0001,
        `no point/half-cell shift at ${x}/${y}`);
    }
    assert.deepEqual(JSON.parse(await readFile(join(root, plan.file.replace('.bin', '.json')), 'utf8')), receipt);
    const repeat = fixture({ dateLine });
    assert.deepEqual(await preparePointReliefRegion(plan, root, repeat), receipt, 'stable immutable receipt');
    closed(repeat);
    if (Math.abs(latitude) >= 50) {
      assert.ok(new Set(f.sources.map(s => widthAt(s.address.south))).size > 1, 'different row postings');
      assert.ok(f.sources.some(s => s.window[0] === 0), 'east neighbor x0 present');
    }
  }));
}

for (const [name, options, match] of [
  ['nodata', { nodata: true }, /nodata/], ['nonfinite', { invalid: NaN }, /invalid/],
  ['range', { invalid: 10001 }, /invalid/], ['missing', { missing: true }, /missing neighbor/],
  ['truncated', { truncated: true }, /missing source crop/],
  ['byte budget', { bytes: 16 * 1024 * 1024 + 1 }, /budget/],
  ['request budget', { requests: 65 }, /budget/],
  ['read budget', { readBytes: 16 * 1024 * 1024 + 1 }, /budget/],
  ['missing identity', { etag: null }, /etag missing/],
  ['geometry', { geometry: { sourceHeight: 3601 } }, /geometry/],
]) test(`reject ${name} and close sources`, () => temporary(async root => {
  const f = fixture(options);
  await assert.rejects(preparePointReliefRegion(pointReliefPlan(23, 0), root, f), match);
  closed(f);
}));

test('abort before opening and during crop', () => temporary(async root => {
  const controller = new AbortController(); controller.abort();
  const before = fixture();
  await assert.rejects(preparePointReliefRegion(pointReliefPlan(23, 0), root,
    { ...before, signal: controller.signal }), { name: 'AbortError' });
  assert.equal(before.sources.length, 0);
  const during = new AbortController(), f = fixture({ onRead: () => during.abort() });
  await assert.rejects(preparePointReliefRegion(pointReliefPlan(23, 0), root,
    { ...f, signal: during.signal }), { name: 'AbortError' });
  closed(f);
  assert.equal(f.sources.reduce((sum, s) => sum + s.reads, 0), 1);
}));

test('reject mutated plan before IO', () => temporary(async root => {
  const f = fixture();
  await assert.rejects(preparePointReliefRegion({ ...pointReliefPlan(23, 0), file: '../foreign.bin' }, root, f), /plan mismatch/);
  assert.equal(f.sources.length, 0);
}));

test('latitude rows are exact north-inclusive points, never interpolated', () => temporary(async root => {
  const plan = pointReliefPlan(50, 0), f = fixture({ rowPattern: true });
  const r = await preparePointReliefRegion(plan, root, f);
  const bytes = await readFile(join(root, plan.file));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const firstRow = Math.round((90 - r.origin[1]) * 3600);
  for (let y = 0; y < 513; y++) {
    const row = firstRow + y, south = 89 - Math.floor(row / 3600);
    const lon = wrap(r.origin[0] + 256 * r.step[0]);
    const expected = 100 + (90 - row / 3600) * 2 + lon * 3 + (row % 2) * 10 + south / 8;
    assert.ok(Math.abs(view.getFloat32((y * 513 + 256) * 4, true) - expected) < .0001);
  }
  closed(f);
}));

test('changed source identity cannot replace permanent receipt', () => temporary(async root => {
  const plan = pointReliefPlan(23, 0);
  const original = await preparePointReliefRegion(plan, root, fixture());
  const changed = fixture({ etag: '"fixture-v2"' });
  await assert.rejects(preparePointReliefRegion(plan, root, changed), /Foreign existing immutable asset/);
  closed(changed);
  assert.deepEqual(JSON.parse(await readFile(join(root, plan.file.replace('.bin', '.json')), 'utf8')), original);
}));

test('a failing close does not leave sibling sources open', () => temporary(async root => {
  const f = fixture({ closeFailure: true });
  await assert.rejects(preparePointReliefRegion(pointReliefPlan(23, 0), root, f), /close failure/);
  assert.ok(f.sources.length > 1); closed(f);
}));

for (const [name, coordinates, dateLine] of [
  ['latitude 50 posting transition', [[50.001, .99], [49.999, .99]], false],
  ['date-line global phase', [[50.001, 179.99], [50.001, -179.99]], true],
]) test(`identical overlapping points and world samples: ${name}`, () => temporary(async root => {
  const prepared = [];
  for (const [lat, lon] of coordinates) {
    const f = fixture({ rowPattern: true, roughLongitude: true, dateLine });
    const receipt = await preparePointReliefRegion(pointReliefPlan(lat, lon), root, f);
    const field = createPointHeightField(await readFile(join(root, receipt.file)), receipt);
    prepared.push({ receipt, field, samples: field.copySamples() });
    closed(f);
  }
  const [a, b] = prepared;
  if (!dateLine) assert.ok(a.receipt.latitude > 50 && b.receipt.latitude < 50);
  const period = 360 * 3600;
  const colA = Math.round((a.receipt.origin[0] + 180) * 3600);
  const colB = Math.round((b.receipt.origin[0] + 180) * 3600);
  const dx = ((colB - colA + period / 2) % period + period) % period - period / 2;
  const dy = Math.round((a.receipt.origin[1] - b.receipt.origin[1]) * 3600);
  const left = Math.max(0, dx), right = Math.min(512, 512 + dx);
  const top = Math.max(0, dy), bottom = Math.min(512, 512 + dy);
  assert.ok(right - left > 80 && bottom - top > 80);
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
    assert.equal(a.samples[y * 513 + x], b.samples[(y - dy) * 513 + x - dx],
      `bit-identical common lattice point ${x}/${y}`);
  }
  let queries = 0;
  for (let y = top + 40; y < bottom - 40; y += 23) for (let x = left + 40; x < right - 40; x += 31) {
    const lat = a.receipt.origin[1] - (y + .37) / 3600;
    const lon = wrap(a.receipt.origin[0] + (x + .31) / 3600);
    const sa = a.field.sample(lat, lon), sb = b.field.sample(lat, lon);
    assert.equal(sa.weight, 1); assert.equal(sb.weight, 1);
    assert.ok(Math.abs(sa.height - sb.height) < 1e-7, 'same world height away from blends (f64 query tolerance)');
    queries++;
  }
  assert.ok(queries > 50);
}));
