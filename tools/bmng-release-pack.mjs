import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BMNG_PACK } from '../engine/world/bmng-source.mjs';

export const BMNG_RECIPE = BMNG_PACK.recipe;
export const BMNG_CATALOG_SHA256 = BMNG_PACK.sourceSha256;
const SHA = /^[a-f0-9]{64}$/;
const RELEASE_ROOT = 'assets/world/imagery/nasa-bmng-august/tiles';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function entryValid(entry, file, maxBytes) {
  return entry?.file === file && Number.isInteger(entry.bytes) && entry.bytes > 0
    && entry.bytes <= maxBytes && SHA.test(entry.sha256);
}

/** Cheap JPEG SOI + SOF geometry check without a full decode. */
export function assertBmngJpegHeader(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4
    || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw Error('BMNG JPEG magic');
  for (let i = 2; i + 8 < bytes.length;) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) { i += 2; continue; }
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2 || i + 2 + length > bytes.length) break;
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
      || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      if (width !== 512 || height !== 512) throw Error('BMNG JPEG dimensions');
      return;
    }
    i += 2 + length;
  }
  throw Error('BMNG JPEG SOF');
}

async function streamHashJpeg(path) {
  const hash = createHash('sha256');
  let used = 0, header = new Uint8Array(0), checked = false;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk); used += chunk.byteLength;
    if (!checked) {
      if (header.length < 65536) {
        const next = new Uint8Array(header.length + chunk.byteLength);
        next.set(header, 0); next.set(chunk, header.length); header = next;
      }
      try { assertBmngJpegHeader(header.subarray(0, Math.min(header.length, 65536))); checked = true; }
      catch (error) { if (header.length >= 65536 || error.message === 'BMNG JPEG dimensions') throw error; }
    }
  }
  if (!checked) assertBmngJpegHeader(header);
  return { bytes: used, sha256: hash.digest('hex') };
}

/** Accept only cooked JPEG tiles, column indexes and the root manifest. */
export function includeBmngReleaseAsset(relativePath) {
  const path = relativePath.replaceAll('\\', '/');
  if (path === RELEASE_ROOT) return true;
  if (!path.startsWith(`${RELEASE_ROOT}/`)) return false;
  const suffix = path.slice(RELEASE_ROOT.length + 1);
  if (['columns', 'columns/7', '7'].includes(suffix)) return true;
  const directory = /^7\/(\d+)$/.exec(suffix);
  if (directory) return Number(directory[1]) < 256 && String(Number(directory[1])) === directory[1];
  if (suffix === 'manifest.json') return true;
  const column = /^columns\/7\/(\d+)\.json$/.exec(suffix);
  if (column) {
    const x = Number(column[1]);
    return Number.isInteger(x) && x >= 0 && x < 256 && String(x) === column[1];
  }
  const tile = /^7\/(\d+)\/(\d+)\.jpg$/.exec(suffix);
  if (!tile) return false;
  const x = Number(tile[1]), y = Number(tile[2]);
  return Number.isInteger(x) && x >= 0 && x < 256 && String(x) === tile[1]
    && Number.isInteger(y) && y >= 0 && y < 128 && String(y) === tile[2];
}

/** Validate the complete v2 cooked pack with bounded sequential streaming hashes. */
export async function verifyBmngReleasePack(root) {
  root = resolve(root);
  let totalBytes = 0, files = 0;
  if ((await stat(join(root, 'manifest.json'))).size !== BMNG_PACK.bytes) throw Error('BMNG release incomplete manifest size');
  const manifestBytes = await readFile(join(root, 'manifest.json'));
  const manifestSha256 = sha(manifestBytes);
  if (manifestSha256 !== BMNG_PACK.sha256) throw Error('BMNG release manifest SHA');
  const manifest = JSON.parse(manifestBytes);
  if (manifest.version !== 2 || manifest.status !== 'complete' || manifest.zoom !== 7
    || manifest.tileSize !== 512 || manifest.recipe !== BMNG_RECIPE
    || manifest.sourceSha256 !== BMNG_CATALOG_SHA256
    || Object.keys(manifest.columns || {}).length !== 256) {
    throw Error('BMNG release incomplete manifest');
  }
  for (let x = 0; x < 256; x++) {
    const colFile = `columns/7/${x}.json`, colEntry = manifest.columns[`7/${x}`];
    if (!entryValid(colEntry, colFile, 65536)) throw Error(`BMNG release column entry ${x}`);
    if ((await stat(join(root, colFile))).size !== colEntry.bytes) throw Error(`BMNG release column size ${x}`);
    const colBytes = await readFile(join(root, colFile));
    if (colBytes.length !== colEntry.bytes || sha(colBytes) !== colEntry.sha256) {
      throw Error(`BMNG release column SHA ${x}`);
    }
    const column = JSON.parse(colBytes);
    if (column.version !== 1 || Object.keys(column.tiles || {}).length !== 128) {
      throw Error(`BMNG release column coverage ${x}`);
    }
    for (let y = 0; y < 128; y++) {
      const file = `7/${x}/${y}.jpg`, entry = column.tiles[`imagery/7/${x}/${y}`];
      if (!entryValid(entry, file, 2 * 1024 * 1024)) throw Error(`BMNG release tile entry ${file}`);
      if ((await stat(join(root, file))).size !== entry.bytes) throw Error(`BMNG release tile size ${file}`);
      const hashed = await streamHashJpeg(join(root, file));
      if (hashed.bytes !== entry.bytes || hashed.sha256 !== entry.sha256) {
        throw Error(`BMNG release tile SHA ${file}`);
      }
      totalBytes += hashed.bytes; files++;
    }
  }
  if (files !== 32768) throw Error('BMNG release file count');
  return { files, totalBytes, manifestSha256 };
}
