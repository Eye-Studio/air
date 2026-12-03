import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EARTH_SPAWN_IMAGERY_MANIFEST_REL,
  EARTH_SPAWN_IMAGERY_PACKAGE_BYTE_BUDGET,
  earthSpawnImageryTerrainTile,
  earthSpawnImageryTileJpegRelFromKey,
  earthSpawnImageryTileKeys,
} from '../tools/helpers/earth-spawn-imagery-contract.mjs';
import {
  assertAdmittedEarthSpawnImagerySnapshot,
  stageEarthSpawnImagery,
  verifyEarthSpawnImageryForPackage,
} from '../tools/helpers/earth-spawn-imagery-package.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('descriptor tile keys match tracked spawn quartet in repository manifest', async () => {
  const keys = earthSpawnImageryTileKeys();
  assert.deepEqual(keys.sort(), [
    'imagery/7/127/47',
    'imagery/7/127/48',
    'imagery/7/128/47',
    'imagery/7/128/48',
  ]);
  const manifest = JSON.parse(
    await readFile(path.join(repoRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL), 'utf8'),
  );
  for (const key of keys) {
    assert.ok(manifest.tiles[key], key);
    assert.equal(manifest.tiles[key].derivation, undefined, key);
  }
  assert.deepEqual(earthSpawnImageryTerrainTile(), [23.90625, -1.40625, 1.40625, 21.09375]);
});

test('verify accepts installed repository quartet under byte budget', async () => {
  const sourceRoot = await realpath(repoRoot);
  const verified = await verifyEarthSpawnImageryForPackage(sourceRoot);
  assert.equal(verified.tiles.length, 4);
  assert.ok(verified.totalBytes <= EARTH_SPAWN_IMAGERY_PACKAGE_BYTE_BUDGET);
  assert.ok(verified.totalBytes > 20000);
});

test('verify rejects incomplete quartet before copy', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'air-earth-spawn-pkg-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const sourceRoot = path.join(base, 'source');
  await mkdir(path.dirname(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL)), { recursive: true });
  await copyFile(
    path.join(repoRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL),
    path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL),
  );
  const missingKey = earthSpawnImageryTileKeys()[0];
  const absSource = await realpath(sourceRoot);
  await assert.rejects(
    () => verifyEarthSpawnImageryForPackage(absSource),
    /missing tile|ENOENT/,
  );
  const manifest = JSON.parse(
    await readFile(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL), 'utf8'),
  );
  for (const key of earthSpawnImageryTileKeys()) {
    const entry = manifest.tiles[key];
    const rel = entry.file.replace(/^\//, '');
    const from = path.join(repoRoot, 'assets/world/imagery/nasa-blue-marble', rel);
    const to = path.join(sourceRoot, 'assets/world/imagery/nasa-blue-marble', rel);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
  }
  const verified = await verifyEarthSpawnImageryForPackage(await realpath(sourceRoot));
  assert.equal(verified.tiles.find(row => row.key === missingKey)?.sha256, manifest.tiles[missingKey].sha256);
});

test('tile jpeg rel is key-derived z/x/y.jpg for tracked quartet', () => {
  for (const key of earthSpawnImageryTileKeys()) {
    assert.match(earthSpawnImageryTileJpegRelFromKey(key), /^\d+\/\d+\/\d+\.jpg$/);
  }
  assert.equal(earthSpawnImageryTileJpegRelFromKey('imagery/7/127/47'), '7/127/47.jpg');
});

test('verify rejects manifest file path not derived from tile key', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'air-earth-spawn-path-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const sourceRoot = path.join(base, 'source');
  await mkdir(path.dirname(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL)), { recursive: true });
  await copyFile(
    path.join(repoRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL),
    path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL),
  );
  for (const key of earthSpawnImageryTileKeys()) {
    const entry = JSON.parse(
      await readFile(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL), 'utf8'),
    ).tiles[key];
    const rel = entry.file.replace(/^\//, '');
    const to = path.join(sourceRoot, 'assets/world/imagery/nasa-blue-marble', rel);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(path.join(repoRoot, 'assets/world/imagery/nasa-blue-marble', rel), to);
  }
  const manifest = JSON.parse(
    await readFile(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL), 'utf8'),
  );
  manifest.tiles[earthSpawnImageryTileKeys()[0]].file = '7/134/31.jpg';
  await writeFile(
    path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL),
    JSON.stringify(manifest, null, 2) + '\n',
  );
  const absSource = await realpath(sourceRoot);
  await assert.rejects(
    () => verifyEarthSpawnImageryForPackage(absSource),
    /file path contract/,
  );
});

test('verify metadata JSON omits jpeg payloads and matches golden quartet snapshot', async () => {
  const sourceRoot = await realpath(repoRoot);
  const manifest = JSON.parse(
    await readFile(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL), 'utf8'),
  );
  const verified = await verifyEarthSpawnImageryForPackage(sourceRoot);
  assert.equal(verified.tileJpegBodies.length, 4);
  assert.equal(JSON.parse(JSON.stringify(verified)).tileJpegBodies, undefined);
  assert.equal(JSON.parse(JSON.stringify(verified)).manifestBody, undefined);
  const keys = earthSpawnImageryTileKeys();
  assert.deepEqual(
    verified.tiles.map(row => ({
      key: row.key,
      file: row.file,
      path: row.path,
      bytes: row.bytes,
      sha256: row.sha256,
    })),
    keys.map(key => ({
      key,
      file: earthSpawnImageryTileJpegRelFromKey(key),
      path: `assets/world/imagery/nasa-blue-marble/${earthSpawnImageryTileJpegRelFromKey(key)}`,
      bytes: manifest.tiles[key].bytes,
      sha256: manifest.tiles[key].sha256,
    })),
  );
  assert.deepEqual(verified.terrainTile, earthSpawnImageryTerrainTile());
  assert.equal(verified.manifestSha256, sha(await readFile(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL))));
});

test('staged package metadata JSON omits jpeg payloads and matches golden snapshot', async t => {
  const sourceRoot = await realpath(repoRoot);
  const destination = await mkdtemp(path.join(os.tmpdir(), 'air-earth-spawn-json-'));
  t.after(() => rm(destination, { recursive: true, force: true }));
  const verified = await verifyEarthSpawnImageryForPackage(sourceRoot);
  const staged = await stageEarthSpawnImagery({ sourceRoot, destination });
  const json = JSON.parse(JSON.stringify(staged));
  for (const file of json.files) {
    assert.equal(file.jpegBody, undefined);
    assert.equal(file.payload, undefined);
  }
  assert.deepEqual(json, {
    kind: 'earth-spawn-imagery',
    packageRel: 'assets/world/imagery/nasa-blue-marble',
    terrainTile: verified.terrainTile,
    totalBytes: verified.totalBytes,
    files: [
      {
        path: EARTH_SPAWN_IMAGERY_MANIFEST_REL,
        bytes: verified.manifestBody.length,
        sha256: verified.manifestSha256,
      },
      ...verified.tiles.map(tile => ({
        path: tile.path,
        bytes: tile.bytes,
        sha256: tile.sha256,
      })),
    ],
  });
});

test('verify rejects derived spawn tile', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'air-earth-spawn-derived-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const sourceRoot = path.join(await realpath(base), 'source');
  await mkdir(path.dirname(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL)), { recursive: true });
  await copyFile(
    path.join(repoRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL),
    path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL),
  );
  for (const key of earthSpawnImageryTileKeys()) {
    const entry = JSON.parse(
      await readFile(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL), 'utf8'),
    ).tiles[key];
    const rel = entry.file.replace(/^\//, '');
    const to = path.join(sourceRoot, 'assets/world/imagery/nasa-blue-marble', rel);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(path.join(repoRoot, 'assets/world/imagery/nasa-blue-marble', rel), to);
  }
  const manifest = JSON.parse(
    await readFile(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL), 'utf8'),
  );
  manifest.tiles[earthSpawnImageryTileKeys()[0]].derivation = {
    method: 'geographic-WMS-fragment-mosaic',
  };
  await writeFile(
    path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL),
    JSON.stringify(manifest, null, 2) + '\n',
  );
  await assert.rejects(
    () => verifyEarthSpawnImageryForPackage(sourceRoot),
    /rejects derived tile/,
  );
});

test('stage copies only manifest and four tracked JPEGs', async t => {
  const sourceRoot = await realpath(repoRoot);
  const destination = await mkdtemp(path.join(os.tmpdir(), 'air-earth-spawn-staged-'));
  t.after(() => rm(destination, { recursive: true, force: true }));
  const staged = await stageEarthSpawnImagery({ sourceRoot, destination });
  assert.equal(staged.files.length, 5);
  for (const file of staged.files) {
    const bytes = await readFile(path.join(destination, file.path));
    assert.equal(sha(bytes), file.sha256, file.path);
  }
  await assert.rejects(
    lstat(path.join(destination, 'assets/world/imagery/nasa-blue-marble/7/134/31.jpg')),
    { code: 'ENOENT' },
  );
});

test('admitted snapshot write ignores post-admission source mutation', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'air-earth-spawn-admit-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const sourceRoot = path.join(base, 'source');
  await mkdir(path.dirname(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL)), { recursive: true });
  await copyFile(
    path.join(repoRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL),
    path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL),
  );
  for (const key of earthSpawnImageryTileKeys()) {
    const manifest = JSON.parse(
      await readFile(path.join(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL), 'utf8'),
    );
    const rel = manifest.tiles[key].file.replace(/^\//, '');
    const to = path.join(sourceRoot, 'assets/world/imagery/nasa-blue-marble', rel);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(path.join(repoRoot, 'assets/world/imagery/nasa-blue-marble', rel), to);
  }
  const absSource = await realpath(sourceRoot);
  const admitted = await verifyEarthSpawnImageryForPackage(absSource);
  assertAdmittedEarthSpawnImagerySnapshot(admitted);
  const mutateKey = earthSpawnImageryTileKeys()[0];
  const mutateRel = admitted.tiles.find(row => row.key === mutateKey).file;
  const mutatePath = path.join(absSource, 'assets/world/imagery/nasa-blue-marble', mutateRel);
  const mutated = await readFile(mutatePath);
  mutated[Math.floor(mutated.length / 2)] ^= 1;
  await writeFile(mutatePath, mutated);
  await assert.rejects(
    () => verifyEarthSpawnImageryForPackage(absSource),
    /sha mismatch/,
  );
  const destination = path.join(base, 'staged');
  const staged = await stageEarthSpawnImagery({ sourceRoot: absSource, destination, admitted });
  const goldenSha = admitted.tiles.find(row => row.key === mutateKey).sha256;
  const packagedPath = path.join(
    destination,
    `assets/world/imagery/nasa-blue-marble/${mutateRel}`,
  );
  const packagedBytes = await readFile(packagedPath);
  assert.equal(sha(packagedBytes), goldenSha);
  assert.notEqual(sha(packagedBytes), sha(await readFile(mutatePath)));
  for (const file of staged.files) {
    const bytes = await readFile(path.join(destination, file.path));
    assert.equal(sha(bytes), file.sha256, file.path);
  }
});
