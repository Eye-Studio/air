import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { planRegion, downloadRegion, main } from '../tools/download-terrain-region.mjs';
import { makeTerrariumPngHeader, sha256Hex } from '../tools/download-terrain.mjs';

test('regional planning wraps date line, bounds requests and deduplicates zoom zero', () => {
  assert.equal(planRegion({ lat: 23, lon: 0 }).tiles.length, 9);
  const plan = planRegion({ lat: 0, lon: 180, zoom: 4 });
  assert.ok(plan.tiles.some(t => t.x === 15));
  assert.ok(plan.tiles.some(t => t.x === 0));
  assert.equal(planRegion({ lat: 0, lon: 0, zoom: 0 }).tiles.length, 1);
  for (const options of [{ lat: 90, lon: 0 }, { lat: 0, lon: 0, zoom: 16 },
    { lat: 0, lon: 0, radius: 5 }, { lat: 0 }, { lat: 0, lon: NaN },
    { lat: 0, lon: Infinity }, { lat: '0', lon: 0 }, { lat: 0, lon: '0' },
    { lat: 0, lon: 0, radius: -1 }, { lat: 0, lon: 0, zoom: 1.5 }]) {
    assert.throws(() => planRegion(options));
  }
});

const response = bytes => ({ ok: true, status: 200, headers: { get: () => null },
  arrayBuffer: async () => bytes });

test('CLI rejects blank numeric values rather than coercing them to zero', async () => {
  await assert.rejects(main(['--lat', '', '--lon', '0']), /expected --lat/);
  await assert.rejects(main(['--lat', '0', '--lon', '  ']), /expected --lat/);
});

test('unrecorded valid PNGs are fetched rather than certified as source assets', async () => {
  const out = mkdtempSync(join(tmpdir(), 'air-region-'));
  try {
    const options = { lat: 23, lon: 0, radius: 0, out };
    const tile = planRegion(options).tiles[0];
    const path = join(out, tile.key);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, makeTerrariumPngHeader(256, 256, 1));
    const bytes = makeTerrariumPngHeader();
    let requests = 0;
    const result = await downloadRegion({ ...options, fetchImpl: async () => {
      requests++;
      return response(bytes);
    } });
    assert.equal(requests, 1);
    assert.equal(result.manifest.tiles[tile.key].sha256, sha256Hex(bytes));
    assert.deepEqual(readFileSync(path), bytes);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('early resume failure retains later checksums and detects valid-PNG tampering', async () => {
  const out = mkdtempSync(join(tmpdir(), 'air-region-'));
  try {
    const bytes = makeTerrariumPngHeader();
    const options = { lat: 23, lon: 0, out, fetchImpl: async () => response(bytes) };
    const first = await downloadRegion(options);
    const tiles = planRegion(options).tiles;
    rmSync(join(out, tiles[0].key));
    await assert.rejects(downloadRegion({ ...options,
      fetchImpl: async () => ({ ok: false, status: 404 }) }), /404/);
    const failed = JSON.parse(readFileSync(join(out, 'region.json')));
    assert.equal(Object.keys(failed.tiles).length, tiles.length - 1);
    assert.equal(failed.bytes, first.manifest.bytes - bytes.length);
    const last = tiles.at(-1);
    assert.equal(failed.tiles[last.key].sha256, sha256Hex(bytes));
    writeFileSync(join(out, last.key), makeTerrariumPngHeader(256, 256, 1));
    let requests = 0;
    const resumed = await downloadRegion({ ...options, fetchImpl: async () => {
      requests++;
      return response(bytes);
    } });
    assert.equal(requests, 2);
    assert.equal(resumed.manifest.status, 'complete');
    assert.equal(resumed.manifest.bytes, first.manifest.bytes);
    assert.deepEqual(readFileSync(join(out, last.key)), bytes);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('malformed or mismatched manifests are rejected without rewriting provenance', async () => {
  const out = mkdtempSync(join(tmpdir(), 'air-region-'));
  try {
    const options = { lat: 23, lon: 0, radius: 0, out,
      fetchImpl: async () => response(makeTerrariumPngHeader()) };
    const { manifest } = await downloadRegion(options);
    const key = Object.keys(manifest.tiles)[0];
    const bad = [null, [], { ...manifest, tiles: null }, { ...manifest, tiles: [] },
      { ...manifest, version: 2 }, { ...manifest, format: 'other' },
      { ...manifest, source: 'https://other.invalid' },
      { ...manifest, tiles: { [key]: { size: 1 } } },
      { ...manifest, tiles: { [key]: { sha256: 'invalid', size: 1 } } }];
    for (const value of bad) {
      const original = JSON.stringify(value);
      writeFileSync(join(out, 'region.json'), original);
      await assert.rejects(downloadRegion({ ...options, fetchImpl: async () => {
        assert.fail('invalid manifest must not fetch');
      } }), /invalid regional|different asset/);
      assert.equal(readFileSync(join(out, 'region.json'), 'utf8'), original);
    }
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('resume counts all verified cache bytes before fetching missing tiles', async () => {
  const out = mkdtempSync(join(tmpdir(), 'air-region-'));
  try {
    const bytes = makeTerrariumPngHeader();
    const options = { lat: 23, lon: 0, out, fetchImpl: async () => response(bytes) };
    await downloadRegion(options);
    const tiles = planRegion(options).tiles;
    rmSync(join(out, tiles[0].key));
    let requests = 0;
    await assert.rejects(downloadRegion({ ...options, maxBytes: bytes.length,
      fetchImpl: async () => { requests++; return response(bytes); } }), /budget exceeded/);
    assert.equal(requests, 0);
    const manifest = JSON.parse(readFileSync(join(out, 'region.json')));
    assert.equal(manifest.status, 'incomplete');
    assert.equal(manifest.bytes, (tiles.length - 1) * bytes.length);
    assert.equal(Object.keys(manifest.tiles).length, tiles.length - 1);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('regional asset pack resumes and preserves source checksums', async () => {
  const out = mkdtempSync(join(tmpdir(), 'air-region-'));
  try {
    let requests = 0;
    const bytes = makeTerrariumPngHeader();
    const options = { lat: 23, lon: 0, out, fetchImpl: async () => {
      requests++;
      return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => bytes };
    } };
    const first = await downloadRegion(options);
    assert.equal(first.manifest.status, 'complete');
    assert.equal(requests, 9);
    await downloadRegion(options);
    assert.equal(requests, 9);
    await assert.rejects(downloadRegion({ ...options, lat: 24 }), /different asset/);
    const manifest = JSON.parse(readFileSync(join(out, 'region.json')));
    assert.equal(Object.keys(manifest.tiles).length, 9);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('budget and HTTP failures leave explicit incomplete region manifests', async () => {
  for (const failure of ['budget', 'http']) {
    const out = mkdtempSync(join(tmpdir(), 'air-region-'));
    try {
      const bytes = makeTerrariumPngHeader();
      await assert.rejects(downloadRegion({ lat: 23, lon: 0, out, maxBytes: 1,
        fetchImpl: async () => failure === 'http' ? { ok: false, status: 404 }
          : { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => bytes },
      }));
      assert.equal(JSON.parse(readFileSync(join(out, 'region.json'))).status, 'incomplete');
    } finally { rmSync(out, { recursive: true, force: true }); }
  }
});
