import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { BMNG_PYRAMID } from '../../engine/world/bmng-pyramid-source.mjs';
import { assertBmngJpegHeader } from '../bmng-release-pack.mjs';
import {
  INDEXED_BMNG_QA_FIXTURE_BYTE_BUDGET,
  INDEXED_BMNG_QA_FIXTURE_COLUMNS,
  INDEXED_BMNG_QA_FIXTURE_ROWS,
  INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES,
  INDEXED_BMNG_QA_FIXTURE_ZOOM,
  indexedBmngQaFixtureChainRelPaths,
  indexedBmngQaFixtureTileKeys,
} from './indexed-bmng-qa-fixture-contract.mjs';
import { indexedBmngTileJpegRelFromKey } from './indexed-bmng-imagery-contract.mjs';
import {
  PUBLIC_BMNG_PYRAMID_JPEG_LIMIT,
  createPublicBmngPyramidReader,
  publicBmngPyramidSha256,
} from './public-bmng-pyramid-http.mjs';

export {
  INDEXED_BMNG_QA_FIXTURE_BYTE_BUDGET,
  INDEXED_BMNG_QA_FIXTURE_PUBLIC_SITE,
  INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES,
  indexedBmngQaFixtureChainRelPaths,
  indexedBmngQaFixtureEastWindow,
  indexedBmngQaFixtureTileKeys,
  indexedBmngQaFixtureWestWindow,
} from './indexed-bmng-qa-fixture-contract.mjs';

function chainZipEntry(rel, bytes) {
  return Object.freeze({
    rel,
    bytes: bytes.length,
    sha256: publicBmngPyramidSha256(bytes),
    body: bytes,
  });
}

function assertChainBytes(entries) {
  const total = entries.reduce((sum, row) => sum + row.bytes, 0);
  assert.equal(total, INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES,
    `indexed BMNG QA fixture verified chain bytes (${total} != ${INDEXED_BMNG_QA_FIXTURE_VERIFIED_CHAIN_BYTES})`);
  assert.ok(total <= INDEXED_BMNG_QA_FIXTURE_BYTE_BUDGET,
    'indexed BMNG QA fixture exceeds 512 KiB budget');
  return total;
}

function validateFixtureTiles(level, columnByX, tileBodies) {
  const zoom = INDEXED_BMNG_QA_FIXTURE_ZOOM;
  assert.equal(level.zoom, zoom);
  for (const x of INDEXED_BMNG_QA_FIXTURE_COLUMNS) {
    const column = columnByX.get(x);
    assert.equal(column.version, 1);
    for (const y of INDEXED_BMNG_QA_FIXTURE_ROWS) {
      const key = `imagery/${zoom}/${x}/${y}`;
      const rel = indexedBmngTileJpegRelFromKey(key);
      const entry = column.tiles[key];
      if (!entry || entry.file !== rel) {
        throw Error(`indexed BMNG QA fixture tile entry: ${key}`);
      }
      const body = tileBodies.get(key);
      if (!body || body.length !== entry.bytes || publicBmngPyramidSha256(body) !== entry.sha256) {
        throw Error(`indexed BMNG QA fixture tile bytes: ${key}`);
      }
      assertBmngJpegHeader(body);
    }
  }
  const keys = new Set(indexedBmngQaFixtureTileKeys());
  assert.equal(tileBodies.size, keys.size);
  for (const key of keys) {
    assert.ok(tileBodies.has(key), key);
  }
}

/**
 * Fetch manifest, level 7, columns 127..129, and six y47..48 JPEGs from trusted HTTPS.
 * All bodies are verified before any write or return.
 */
export async function verifyIndexedBmngQaFixtureFromPublic(
  site,
  { fetch = globalThis.fetch } = {},
) {
  const { read, readJson } = createPublicBmngPyramidReader(site, { fetch });
  const entries = [];
  const manifestBody = await read('manifest.json', BMNG_PYRAMID);
  entries.push(chainZipEntry('manifest.json', manifestBody));
  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBody));
  const levelExpected = manifest.levels[String(INDEXED_BMNG_QA_FIXTURE_ZOOM)];
  if (!levelExpected) throw Error('indexed BMNG QA fixture missing level 7 entry');
  const levelBody = await read(levelExpected.file, levelExpected);
  entries.push(chainZipEntry(levelExpected.file, levelBody));
  const level = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(levelBody));

  const columnByX = new Map();
  for (const x of INDEXED_BMNG_QA_FIXTURE_COLUMNS) {
    const columnKey = `${INDEXED_BMNG_QA_FIXTURE_ZOOM}/${x}`;
    const columnExpected = level.columns[columnKey];
    const columnBody = await read(columnExpected.file, columnExpected);
    entries.push(chainZipEntry(columnExpected.file, columnBody));
    columnByX.set(x, JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(columnBody)));
  }

  const tileBodies = new Map();
  for (const x of INDEXED_BMNG_QA_FIXTURE_COLUMNS) {
    const column = columnByX.get(x);
    for (const y of INDEXED_BMNG_QA_FIXTURE_ROWS) {
      const tileKey = `imagery/${INDEXED_BMNG_QA_FIXTURE_ZOOM}/${x}/${y}`;
      const jpegRel = indexedBmngTileJpegRelFromKey(tileKey);
      const tileExpected = column.tiles[tileKey];
      const jpegBody = await read(jpegRel, tileExpected, PUBLIC_BMNG_PYRAMID_JPEG_LIMIT);
      entries.push(chainZipEntry(jpegRel, jpegBody));
      tileBodies.set(tileKey, jpegBody);
    }
  }

  validateFixtureTiles(level, columnByX, tileBodies);
  const totalBytes = assertChainBytes(entries);
  assertIndexedBmngQaFixtureChainAllowlist(entries);

  return Object.freeze({
    site,
    packRoot: BMNG_PYRAMID.root,
    manifestSha256: BMNG_PYRAMID.sha256,
    totalBytes,
    chain: entries,
    tileKeys: indexedBmngQaFixtureTileKeys(),
  });
}

export function assertIndexedBmngQaFixtureChainAllowlist(chain) {
  const allowlist = indexedBmngQaFixtureChainRelPaths();
  if (!Array.isArray(chain) || chain.length !== allowlist.length) {
    throw Error('indexed BMNG QA fixture chain allowlist contract');
  }
  assert.deepEqual(chain.map(row => row.rel), [...allowlist]);
}

export function assertAdmittedIndexedBmngQaFixture(admitted) {
  if (!admitted || typeof admitted !== 'object' || !Array.isArray(admitted.chain)) {
    throw Error('indexed BMNG QA fixture admitted snapshot required');
  }
  assertIndexedBmngQaFixtureChainAllowlist(admitted.chain);
  assertChainBytes(admitted.chain);
  for (const row of admitted.chain) {
    if (publicBmngPyramidSha256(row.body) !== row.sha256 || row.body.length !== row.bytes) {
      throw Error(`indexed BMNG QA fixture admitted integrity: ${row.rel}`);
    }
  }
}

async function mkdirNonRecursiveExclusive(dir) {
  try {
    await mkdir(dir, { recursive: false });
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw Error('indexed BMNG QA fixture destination already exists');
    }
    throw error;
  }
}

async function mkdirParentIfNeeded(target) {
  const parent = dirname(target);
  if (parent === target) return;
  try {
    await mkdir(parent, { recursive: false });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

async function writeChain(destination, chain) {
  const files = [];
  for (const row of chain) {
    const target = join(destination, row.rel);
    await mkdirParentIfNeeded(target);
    await writeFile(target, row.body, { flag: 'wx' });
    files.push({ path: row.rel, bytes: row.bytes, sha256: row.sha256 });
  }
  return files;
}

/**
 * Stage verified chain under an explicit absolute destination (tiles-lod layout).
 * Without `admitted`, fetches from `site` first.
 */
export async function stageIndexedBmngQaFixture({
  destination,
  site,
  admitted,
  fetch = globalThis.fetch,
}) {
  assert.ok(typeof destination === 'string' && destination.length > 0);
  assert.ok(isAbsolute(destination), 'indexed BMNG QA fixture destination must be absolute');
  const absDest = resolve(destination);
  const verified = admitted !== undefined
    ? (assertAdmittedIndexedBmngQaFixture(admitted), admitted)
    : await verifyIndexedBmngQaFixtureFromPublic(site, { fetch });
  assertIndexedBmngQaFixtureChainAllowlist(verified.chain);
  await mkdirNonRecursiveExclusive(absDest);
  const files = await writeChain(absDest, verified.chain);
  return Object.freeze({
    kind: 'indexed-bmng-qa-adjacent-z7',
    destination: absDest,
    manifestSha256: verified.manifestSha256,
    totalBytes: verified.totalBytes,
    tileKeys: verified.tileKeys,
    files,
  });
}