import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ETOPO60_PACK, ETOPO60_SOURCE } from '../engine/terrain/etopo-source.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const ETOPO_RELEASE_FILES = Object.freeze(['manifest.json',
  ...Array.from({ length: ETOPO60_SOURCE.tileRows }, (_, y) =>
    Array.from({ length: ETOPO60_SOURCE.tileColumns }, (_, x) => `${x}/${y}.airtile`)).flat()]);

/** Validate the pinned complete pack with bounded sequential reads. */
export async function verifyEtopoReleasePack(root, { read = path => readFile(join(root, path)),
  size = async path => (await stat(join(root, path))).size } = {}) {
  if (await size('manifest.json') !== ETOPO60_PACK.manifestBytes) throw Error('ETOPO release manifest size');
  const bytes = await read('manifest.json');
  if (bytes.length !== ETOPO60_PACK.manifestBytes || sha(bytes) !== ETOPO60_PACK.manifestSha256) {
    throw Error('ETOPO release manifest SHA');
  }
  const manifest = JSON.parse(bytes);
  if (manifest.status !== 'complete' || Object.keys(manifest.tiles).length !== ETOPO60_PACK.tileCount) {
    throw Error('ETOPO release incomplete manifest');
  }
  let total = 0;
  for (const file of ETOPO_RELEASE_FILES.slice(1)) {
    const [x, y] = file.replace('.airtile', '').split('/');
    const entry = manifest.tiles[`relief60/${x}/${y}`];
    if (entry?.file !== file || entry.bytes !== ETOPO60_PACK.tileBytes
      || await size(file) !== ETOPO60_PACK.tileBytes) throw Error(`ETOPO release tile size/address: ${file}`);
    const data = await read(file);
    if (data.length !== entry.bytes || sha(data) !== entry.sha256) throw Error(`ETOPO release tile SHA: ${file}`);
    total += data.length;
  }
  if (total !== ETOPO60_PACK.bytes) throw Error('ETOPO release total bytes');
  return { tiles: ETOPO60_PACK.tileCount, bytes: total, manifestSha256: ETOPO60_PACK.manifestSha256 };
}
