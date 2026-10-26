import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { BMNG_PACK } from '../engine/world/bmng-source.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const SAMPLES = [[0, 0], [255, 127], [0, 64], [255, 64], [134, 30], [189, 44], [248, 96], [128, 63]];
export async function verifyPublicBmngRelease(site, { fetch = globalThis.fetch } = {}) {
  const base = new URL(site);
  if (base.protocol !== 'https:' || base.username || base.password) throw Error('BMNG verification requires trusted HTTPS');
  const prefix = new URL(BMNG_PACK.root + '/', base);
  async function read(file, expected) {
    if (!expected || !Number.isInteger(expected.bytes) || expected.bytes <= 0 || expected.bytes > 2 * 1024 * 1024
      || !/^[a-f0-9]{64}$/.test(expected.sha256)) throw Error('Public BMNG entry');
    const response = await fetch(new URL(file, prefix), { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw Error(`Public BMNG HTTP ${response.status}: ${file}`);
    let reader;
    try {
      const declared = response.headers.get('content-length');
      if (declared !== null && Number(declared) !== expected.bytes) throw Error(`Public BMNG size: ${file}`);
      reader = response.body.getReader();
      const bytes = new Uint8Array(expected.bytes); let used = 0, chunks = 0;
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        if (++chunks > 16384 || used + value.length > bytes.length) throw Error(`Public BMNG transfer budget: ${file}`);
        bytes.set(value, used); used += value.length;
      }
      if (used !== bytes.length || sha(bytes) !== expected.sha256) throw Error(`Public BMNG integrity: ${file}`);
      return bytes;
    } catch (error) {
      if (reader) await reader.cancel(error).catch(() => {});
      else await response.body?.cancel(error).catch(() => {});
      throw error;
    } finally { reader?.releaseLock(); }
  }
  const manifest = JSON.parse(new TextDecoder().decode(await read('manifest.json', BMNG_PACK)));
  const columns = new Map(), samples = [];
  for (const [x, y] of SAMPLES) {
    if (!columns.has(x)) columns.set(x, JSON.parse(new TextDecoder().decode(await read(`columns/7/${x}.json`, manifest.columns[`7/${x}`]))));
    const entry = columns.get(x).tiles[`imagery/7/${x}/${y}`];
    if (entry.file !== `7/${x}/${y}.jpg`) throw Error('Public BMNG tile path');
    await read(entry.file, entry); samples.push({ file: entry.file, bytes: entry.bytes, sha256: entry.sha256 });
  }
  return { status: 'PASS', manifestSha256: BMNG_PACK.sha256, samples,
    scope: 'Pinned manifest, column indexes and eight global HTTP samples; all32768 verified in image build, not exhaustively over HTTP' };
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  if (!process.argv[2]) throw Error('Expected public HTTPS site URL');
  console.log(JSON.stringify(await verifyPublicBmngRelease(process.argv[2]), null, 2));
}
