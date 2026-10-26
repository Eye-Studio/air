import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, link, rm, stat, readFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BMNG_IDS } from './acquire-bmng-global.mjs';
import { cookBmngGlobal } from './cook-bmng-global.mjs';
import { BMNG_CATALOG_SHA256, verifyBmngReleasePack } from './bmng-release-pack.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const SHA = /^[a-f0-9]{64}$/;

async function fileSha(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

/** Verify an existing pinned source; never mutates the file. */
export async function verifyBmngSourceFile(path, entry) {
  if (!entry || !Number.isInteger(entry.bytes) || entry.bytes <= 0 || !SHA.test(entry.sha256)) {
    throw Error('BMNG source entry');
  }
  if ((await stat(path)).size !== entry.bytes) throw Error('BMNG source size mismatch');
  if (await fileSha(path) !== entry.sha256) throw Error('BMNG source SHA mismatch');
}

export async function downloadBmngSource(path, entry, { fetch = globalThis.fetch,
  signal = AbortSignal.timeout(15 * 60 * 1000) } = {}) {
  if (!entry?.url || !Number.isInteger(entry.bytes) || entry.bytes <= 0 || !SHA.test(entry.sha256)) {
    throw Error('BMNG source entry');
  }
  signal.throwIfAborted();
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.part`;
  let file, reader, response;
  try {
    response = await fetch(entry.url, { signal, redirect: 'error' });
    if (!response.ok) throw Error(`BMNG source HTTP ${response.status}`);
    const length = response.headers.get('content-length');
    if (length !== null && Number(length) !== entry.bytes) throw Error('BMNG source advertised size');
    file = await open(temp, 'wx'); reader = response.body.getReader();
    const hash = createHash('sha256'); let used = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      signal.throwIfAborted(); used += value.byteLength;
      if (used > entry.bytes) throw Error('BMNG source exceeds budget');
      hash.update(value); await file.writeFile(value);
    }
    if (used !== entry.bytes || hash.digest('hex') !== entry.sha256) {
      throw Error('BMNG source transfer size/SHA mismatch');
    }
    await file.close(); file = null;
    await link(temp, path);
  } catch (error) {
    await reader?.cancel(error).catch(() => {});
    if (!reader) await response?.body?.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader?.releaseLock(); await file?.close(); await rm(temp, { force: true });
  }
}

/** Reuse verified sources; download only absent files. Never replace corrupt locals. */
export async function ensureBmngSourceFile(path, entry, { fetch } = {}) {
  try {
    await verifyBmngSourceFile(path, entry);
    return 'reused';
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await downloadBmngSource(path, entry, { fetch });
    return 'downloaded';
  }
}

async function ensureAllSources(root, tiles, { fetch, onProgress }) {
  const queue = BMNG_IDS.map(id => {
    const entry = tiles[id];
    if (!entry?.file || entry.file !== `source/world.200408.3x21600x21600.${id}_geo.tif`) {
      throw Error(`BMNG catalog source ${id}`);
    }
    return { id, entry, path: join(root, entry.file) };
  });
  const failures = [];
  async function worker() {
    while (queue.length) {
      const item = queue.shift();
      try {
        const action = await ensureBmngSourceFile(item.path, item.entry, { fetch });
        onProgress(`${item.id}: ${action === 'reused' ? 'verified permanent source reused' : 'READY'}`);
      } catch (error) { failures.push(Error(`${item.id}: ${error.message}`)); }
    }
  }
  await Promise.all([worker(), worker()]);
  if (failures.length) {
    throw new AggregateError(failures, 'BMNG sources incomplete; corrupt locals preserved');
  }
}

export async function prepareBmngRelease({ root, fetch, onProgress = console.log } = {}) {
  root = resolve(root || 'assets/world/imagery/nasa-bmng-august');
  const pack = join(root, 'tiles');
  try {
    const result = await verifyBmngReleasePack(pack);
    onProgress('Reusing complete SHA-verified BMNG release pack');
    return result;
  } catch (error) { onProgress(`Preparing BMNG release pack: ${error.message}`); }

  const catalogPath = join(root, 'source-manifest.json');
  const catalogBytes = await readFile(catalogPath);
  if (sha(catalogBytes) !== BMNG_CATALOG_SHA256) throw Error('BMNG catalog SHA mismatch');
  const catalog = JSON.parse(catalogBytes);
  if (catalog.version !== 1 || catalog.month !== '2004-08' || catalog.status !== 'complete'
    || Object.keys(catalog.tiles || {}).length !== 8) {
    throw Error('Complete global BMNG source catalog required');
  }
  await ensureAllSources(root, catalog.tiles, { fetch, onProgress });
  await cookBmngGlobal(root, { onProgress });
  return verifyBmngReleasePack(pack);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const root = resolve(process.argv.find(value => value.startsWith('--root='))?.slice(7)
    || 'assets/world/imagery/nasa-bmng-august');
  console.log(JSON.stringify(await prepareBmngRelease({ root })));
}
