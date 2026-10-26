import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, link, rm, stat } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ETOPO60_SOURCE } from '../engine/terrain/etopo-source.mjs';
import { cookEtopoTiles } from './cook-etopo-tiles.mjs';
import { verifyEtopoReleasePack } from './etopo-release-pack.mjs';

async function verifySource(path) {
  if ((await stat(path)).size !== ETOPO60_SOURCE.bytes) throw Error('ETOPO source size mismatch');
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  if (hash.digest('hex') !== ETOPO60_SOURCE.sha256) throw Error('ETOPO source SHA mismatch');
}

export async function downloadEtopoSource(path, { fetch = globalThis.fetch,
  signal = AbortSignal.timeout(15 * 60 * 1000) } = {}) {
  signal.throwIfAborted();
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.part`;
  let file, reader, response;
  try {
    response = await fetch(ETOPO60_SOURCE.url, { signal, redirect: 'error' });
    if (!response.ok) throw Error(`ETOPO source HTTP ${response.status}`);
    const length = response.headers.get('content-length');
    if (length !== null && Number(length) !== ETOPO60_SOURCE.bytes) throw Error('ETOPO source advertised size');
    file = await open(temp, 'wx'); reader = response.body.getReader();
    const hash = createHash('sha256'); let used = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      signal.throwIfAborted(); used += value.byteLength;
      if (used > ETOPO60_SOURCE.bytes) throw Error('ETOPO source exceeds budget');
      hash.update(value); await file.writeFile(value);
    }
    if (used !== ETOPO60_SOURCE.bytes || hash.digest('hex') !== ETOPO60_SOURCE.sha256) {
      throw Error('ETOPO source transfer size/SHA mismatch');
    }
    await file.close(); file = null;
    // Same-directory hard link is an atomic no-replace publication.
    await link(temp, path);
  } catch (error) {
    await reader?.cancel(error).catch(() => {});
    if (!reader) await response?.body?.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader?.releaseLock(); await file?.close(); await rm(temp, { force: true });
  }
}

export async function prepareEtopoRelease({ source, output, fetch, onProgress = console.log }) {
  try {
    const result = await verifyEtopoReleasePack(output);
    onProgress('Reusing complete SHA-verified ETOPO release pack'); return result;
  } catch (error) { onProgress(`Preparing ETOPO release pack: ${error.message}`); }
  try { await verifySource(source); }
  catch (error) {
    // Never replace a user's corrupt or different source file silently.
    if (error.code !== 'ENOENT') throw error;
    await downloadEtopoSource(source, { fetch });
  }
  await cookEtopoTiles({ source, output, onProgress });
  return verifyEtopoReleasePack(output);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const arg = key => process.argv.find(value => value.startsWith(`${key}=`))?.slice(key.length + 1);
  const output = resolve(arg('--out') || 'assets/world/terrain/global/tiles-60s');
  const source = resolve(arg('--source') || join(dirname(output), ETOPO60_SOURCE.file));
  console.log(JSON.stringify(await prepareEtopoRelease({ source, output })));
}
