import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { ETOPO60_PACK } from '../engine/terrain/etopo-source.mjs';

const SAMPLE_FILES = Object.freeze(['0/0.airtile', '71/35.airtile', '0/17.airtile',
  '71/17.airtile', '37/8.airtile', '38/8.airtile', '53/12.airtile', '35/13.airtile']);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export async function verifyPublicEtopoRelease(site, { fetch = globalThis.fetch } = {}) {
  const base = new URL(site);
  if (base.protocol !== 'https:' || base.username || base.password) throw Error('ETOPO verification requires trusted HTTPS');
  const prefix = new URL('/assets/world/terrain/global/tiles-60s/', base);
  async function read(file, expectedBytes) {
    const response = await fetch(new URL(file, prefix), { cache: 'no-store', redirect: 'error',
      signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error(`Public ETOPO HTTP ${response.status}: ${file}`);
    let reader;
    try {
      const declared = response.headers.get('content-length');
      if (declared !== null && Number(declared) !== expectedBytes) throw Error(`Public ETOPO size: ${file}`);
      reader = response.body.getReader();
      const bytes = new Uint8Array(expectedBytes); let used = 0, chunks = 0;
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        if (++chunks > 16384 || used + value.length > bytes.length) throw Error(`Public ETOPO transfer budget: ${file}`);
        bytes.set(value, used); used += value.length;
      }
      if (used !== expectedBytes) throw Error(`Public ETOPO truncated: ${file}`);
      return bytes;
    } catch (error) {
      if (reader) await reader.cancel(error).catch(() => {});
      else await response.body?.cancel(error).catch(() => {});
      throw error;
    } finally { reader?.releaseLock(); }
  }
  const manifestBytes = await read('manifest.json', ETOPO60_PACK.manifestBytes);
  if (hash(manifestBytes) !== ETOPO60_PACK.manifestSha256) throw Error('Public ETOPO manifest SHA');
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  const samples = [];
  for (const file of SAMPLE_FILES) {
    const key = 'relief60/' + file.replace('.airtile', '');
    const entry = manifest.tiles[key];
    const bytes = await read(file, ETOPO60_PACK.tileBytes);
    if (hash(bytes) !== entry.sha256) throw Error(`Public ETOPO tile SHA: ${file}`);
    samples.push({ file, bytes: bytes.length, sha256: entry.sha256 });
  }
  return { status: 'PASS', manifestSha256: ETOPO60_PACK.manifestSha256, samples,
    scope: 'Pinned public manifest and eight geographic samples; complete pack is verified during image build, not exhaustively over HTTP' };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  if (!process.argv[2]) throw Error('Expected public HTTPS site URL');
  console.log(JSON.stringify(await verifyPublicEtopoRelease(process.argv[2]), null, 2));
}
