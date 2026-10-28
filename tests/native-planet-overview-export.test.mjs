import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildPlanetOverviewPacket, serializePlanetOverviewPacket } from '../native/tools/export-planet-overview.mjs';
import { buildEarthScenePacket } from '../native/tools/export-earth-scene.mjs';
import { createAssetRootFetch, resolveDefaultAssetRoot } from '../native/tools/earth-terrain-assets.mjs';
import { loadGlobalRelief } from '../engine/terrain/planet-relief-stream.mjs';

const root = resolveDefaultAssetRoot();
const asset = 'assets/world/terrain/global/relief-10min.airdem';
const sourcePath = join(root, asset);
const sourceHash = '28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function temporary(run) {
  const dir = mkdtempSync(join(tmpdir(), 'air-planet-overview-'));
  return Promise.resolve().then(() => run(dir)).finally(() => {
    assert.match(relative(resolve(tmpdir()), resolve(dir)), /^air-planet-overview-[^/\\]+$/);
    rmSync(dir, { recursive: true, force: true });
  });
}

function cli(script, args) {
  return spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], {
    cwd: root, encoding: 'utf8', timeout: 30000,
  });
}

test('Node overview uses pinned real source and exact shared GPU packets at multiple radii', async () => {
  assert.equal(typeof window, 'undefined');
  assert.equal(hash(readFileSync(sourcePath)), sourceHash);
  for (const radius of [100000, 6371000, 7000000]) {
    const canonical = await loadGlobalRelief({ radius, fetch: createAssetRootFetch(root), crypto: webcrypto });
    const packet = await buildPlanetOverviewPacket({ radius });
    assert.ok(packet instanceof Float32Array);
    assert.deepEqual(packet, canonical.packet);
    assert.deepEqual(packet, canonical.overview.gpuPacket(radius));
    assert.equal(packet.length, 16 + 2160 * 1080);
    assert.deepEqual(Array.from(packet.subarray(0, 4)), [1, 1, 2160, 1080]);
    assert.ok(packet.every(Number.isFinite));
    if (radius === 6371000) assert.deepEqual(await buildPlanetOverviewPacket(), packet);
  }
  assert.equal(hash(readFileSync(sourcePath)), sourceHash, 'permanent source remains unchanged');
});

test('overview rejects invalid arguments before IO', async () => {
  for (const radius of [NaN, Infinity, -Infinity, -1, 0, 99999, '6371000', null, {}, []]) {
    await assert.rejects(() => buildPlanetOverviewPacket({ radius, assetRoot: 'missing' }), /radius/);
  }
  for (const assetRoot of ['', null, 42]) {
    await assert.rejects(() => buildPlanetOverviewPacket({ assetRoot }), /assetRoot/);
  }
  await assert.rejects(() => buildPlanetOverviewPacket(null), TypeError);
});

test('missing, truncated and same-size corrupt source fail without fallback or acquisition', () => temporary(async dir => {
  await assert.rejects(() => buildPlanetOverviewPacket({ assetRoot: join(dir, 'absent') }), /assetRoot/);
  await assert.rejects(() => buildPlanetOverviewPacket({ assetRoot: dir }), /404/);
  const target = join(dir, asset);
  mkdirSync(join(dir, 'assets/world/terrain/global'), { recursive: true });
  writeFileSync(target, new Uint8Array(32));
  await assert.rejects(() => buildPlanetOverviewPacket({ assetRoot: dir }), /transfer size/);
  const corrupt = readFileSync(sourcePath);
  corrupt[corrupt.length - 1] ^= 1;
  writeFileSync(target, corrupt);
  await assert.rejects(() => buildPlanetOverviewPacket({ assetRoot: dir }), /integrity/);
}));

test('serialization writes explicit little-endian floats including typed-array subviews', () => {
  const packet = new Float32Array([99, 1, -2.5, -0, 0.125, 99]).subarray(1, 5);
  const bytes = serializePlanetOverviewPacket(packet);
  assert.deepEqual(Array.from(bytes), [0, 0, 128, 63, 0, 0, 32, 192, 0, 0, 0, 128, 0, 0, 0, 62]);
  assert.throws(() => serializePlanetOverviewPacket([1]), TypeError);
});

test('Earth CLI preserves JSON and writes exact canonical little-endian sibling artifact', () => temporary(async dir => {
  const output = join(dir, 'earth-scene.json');
  const result = cli('../native/tools/export-earth-scene.mjs', [output]);
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.equal(readFileSync(output, 'utf8'), JSON.stringify(await buildEarthScenePacket()));
  const bytes = readFileSync(join(dir, 'planet-overview.bin'));
  const packet = await buildPlanetOverviewPacket();
  assert.equal(bytes.length, packet.byteLength);
  for (let i = 0; i < packet.length; i++) assert.equal(bytes.readFloatLE(i * 4), packet[i]);
}));

test('standalone CLI accepts local root/radius and rejects invalid or missing arguments', () => temporary(async dir => {
  const script = '../native/tools/export-planet-overview.mjs';
  const output = join(dir, 'overview.bin');
  const result = cli(script, [output, root, '7000000']);
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.deepEqual(readFileSync(output), Buffer.from(serializePlanetOverviewPacket(await buildPlanetOverviewPacket({ radius: 7000000 }))));
  for (const args of [[], [output, root, 'NaN'], [output, root, '0'], [output, root, '6371000', 'extra'], [output, dir]]) {
    const rejected = cli(script, args);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /Usage:|radius|404/);
  }
}));
