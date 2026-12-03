/** Windows demo packaging for the native Earth spawn satellite quartet only. */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, posix, resolve } from 'node:path';
import {
  EARTH_SPAWN_IMAGERY_MANIFEST_REL,
  EARTH_SPAWN_IMAGERY_PACK_REL,
  EARTH_SPAWN_IMAGERY_PACKAGE_BYTE_BUDGET,
  EARTH_SPAWN_IMAGERY_SOURCE_ID,
  earthSpawnImageryTerrainTile,
  earthSpawnImageryTileJpegRelFromKey,
  earthSpawnImageryTileKeys,
  earthSpawnImageryWindow,
} from './earth-spawn-imagery-contract.mjs';

export {
  EARTH_SPAWN_IMAGERY_MANIFEST_REL,
  EARTH_SPAWN_IMAGERY_PACK_REL,
  EARTH_SPAWN_IMAGERY_PACKAGE_BYTE_BUDGET,
  earthSpawnImageryTerrainTile,
  earthSpawnImageryTileJpegRelFromKey,
  earthSpawnImageryTileKeys,
  earthSpawnImageryWindow,
} from './earth-spawn-imagery-contract.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const LOWER_HEX_SHA256 = /^[0-9a-f]{64}$/;

function assertSpawnManifestContract(manifest) {
  if (manifest?.version !== 1) {
    throw new Error('spawn manifest version contract');
  }
  if (manifest?.source?.id !== EARTH_SPAWN_IMAGERY_SOURCE_ID) {
    throw new Error('spawn manifest source contract');
  }
  if (!manifest?.tiles || typeof manifest.tiles !== 'object') {
    throw new Error('spawn manifest tiles contract');
  }
}

/**
 * All-or-nothing verify matching `native/src/world/earth_spawn_imagery.rs`
 * before any package copy. Reads only the explicit manifest and quartet paths.
 */
export async function verifyEarthSpawnImageryForPackage(sourceRoot) {
  assert.ok(typeof sourceRoot === 'string' && isAbsolute(sourceRoot), 'Absolute source root required');
  const tileKeys = earthSpawnImageryTileKeys();
  assert.equal(tileKeys.length, 4);
  const manifestPath = resolve(sourceRoot, EARTH_SPAWN_IMAGERY_MANIFEST_REL);
  const manifestBody = await readFile(manifestPath);
  const manifest = JSON.parse(manifestBody.toString('utf8'));
  assertSpawnManifestContract(manifest);
  const packRoot = resolve(sourceRoot, EARTH_SPAWN_IMAGERY_PACK_REL);
  const tiles = [];
  const tileJpegBodies = [];
  for (const key of tileKeys) {
    const entry = manifest.tiles[key];
    if (!entry || typeof entry !== 'object') {
      throw new Error(`spawn window missing tile: ${key}`);
    }
    if (entry.derivation != null) {
      throw new Error(`spawn imagery rejects derived tile: ${key}`);
    }
    if (!LOWER_HEX_SHA256.test(entry.sha256 ?? '')) {
      throw new Error(`spawn imagery invalid sha for ${key}`);
    }
    const expectedRel = earthSpawnImageryTileJpegRelFromKey(key);
    const rel = String(entry.file).replace(/^\//, '');
    if (rel !== expectedRel) {
      throw new Error(`spawn imagery file path contract: ${key}`);
    }
    const jpegPath = resolve(packRoot, rel);
    const bytes = await readFile(jpegPath);
    if (bytes.length !== entry.bytes) {
      throw new Error(`spawn imagery size mismatch: ${key}`);
    }
    if (sha(bytes) !== entry.sha256) {
      throw new Error(`spawn imagery sha mismatch: ${key}`);
    }
    if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      throw new Error(`spawn imagery not jpeg: ${key}`);
    }
    tileJpegBodies.push(bytes);
    tiles.push({
      key,
      file: rel,
      path: posix.join(EARTH_SPAWN_IMAGERY_PACK_REL, rel),
      bytes: bytes.length,
      sha256: entry.sha256,
    });
  }
  const totalBytes = tiles.reduce((sum, row) => sum + row.bytes, 0) + manifestBody.length;
  assert.ok(
    totalBytes <= EARTH_SPAWN_IMAGERY_PACKAGE_BYTE_BUDGET,
    `spawn imagery package exceeds byte budget (${totalBytes} > ${EARTH_SPAWN_IMAGERY_PACKAGE_BYTE_BUDGET})`,
  );
  const result = {
    manifestPath,
    manifestSha256: sha(manifestBody),
    tiles,
    totalBytes,
    terrainTile: earthSpawnImageryTerrainTile(),
    window: earthSpawnImageryWindow(),
  };
  Object.defineProperty(result, 'manifestBody', { value: manifestBody, enumerable: false });
  Object.defineProperty(result, 'tileJpegBodies', { value: tileJpegBodies, enumerable: false });
  return result;
}

/** Package copy uses admitted bytes only; does not reread JPEGs from sourceRoot. */
export function assertAdmittedEarthSpawnImagerySnapshot(admitted) {
  if (!admitted || typeof admitted !== 'object') {
    throw new Error('spawn imagery admitted snapshot required');
  }
  if (admitted.tiles?.length !== 4) {
    throw new Error('spawn imagery admitted snapshot tiles contract');
  }
  const manifestBody = admitted.manifestBody;
  if (!Buffer.isBuffer(manifestBody) && !(manifestBody instanceof Uint8Array)) {
    throw new Error('spawn imagery admitted manifest body contract');
  }
  const tileJpegBodies = admitted.tileJpegBodies;
  if (!Array.isArray(tileJpegBodies) || tileJpegBodies.length !== 4) {
    throw new Error('spawn imagery admitted jpeg bodies contract');
  }
  if (sha(manifestBody) !== admitted.manifestSha256) {
    throw new Error('spawn imagery admitted manifest sha contract');
  }
  for (let i = 0; i < 4; i++) {
    const tile = admitted.tiles[i];
    const body = tileJpegBodies[i];
    if (!Buffer.isBuffer(body) && !(body instanceof Uint8Array)) {
      throw new Error(`spawn imagery admitted jpeg body contract: ${tile.key}`);
    }
    if (body.length !== tile.bytes) {
      throw new Error(`spawn imagery admitted size contract: ${tile.key}`);
    }
    if (sha(body) !== tile.sha256) {
      throw new Error(`spawn imagery admitted sha contract: ${tile.key}`);
    }
  }
}

async function writeEarthSpawnImageryPackageFromAdmitted(verified, destination) {
  const manifestTarget = join(destination, EARTH_SPAWN_IMAGERY_MANIFEST_REL);
  await mkdir(dirname(manifestTarget), { recursive: true });
  await writeFile(manifestTarget, verified.manifestBody);
  const files = [{
    path: EARTH_SPAWN_IMAGERY_MANIFEST_REL,
    bytes: verified.manifestBody.length,
    sha256: verified.manifestSha256,
  }];
  for (let i = 0; i < verified.tiles.length; i++) {
    const tile = verified.tiles[i];
    const jpegBody = verified.tileJpegBodies[i];
    const to = join(destination, tile.path);
    await mkdir(dirname(to), { recursive: true });
    await writeFile(to, jpegBody);
    files.push({
      path: tile.path,
      bytes: tile.bytes,
      sha256: tile.sha256,
    });
  }
  assert.equal(files.length, 5, 'spawn imagery package is manifest plus four JPEGs');
  return {
    kind: 'earth-spawn-imagery',
    packageRel: EARTH_SPAWN_IMAGERY_PACK_REL,
    terrainTile: verified.terrainTile,
    files,
    totalBytes: verified.totalBytes,
  };
}

/**
 * Stages manifest + quartet JPEGs. Pass `admitted` from a prior verify so copy
 * uses immutable admitted bytes (native demo preflight). Without `admitted`,
 * verifies fresh from `sourceRoot` for standalone helper use.
 */
export async function stageEarthSpawnImagery({ sourceRoot, destination, admitted }) {
  assert.ok(typeof destination === 'string' && destination.length > 0);
  const verified = admitted !== undefined
    ? (assertAdmittedEarthSpawnImagerySnapshot(admitted), admitted)
    : await verifyEarthSpawnImageryForPackage(sourceRoot);
  return writeEarthSpawnImageryPackageFromAdmitted(verified, destination);
}
