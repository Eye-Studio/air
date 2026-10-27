import { readFile, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { worldcoverOutputTileAt } from '../engine/world/worldcover-source.mjs';
import { ANNUAL_RECIPE } from './cook-worldcover-tile.mjs';
import { createDetailAdmission } from './world-detail-admission.mjs';
import { createPermanentDataJobs } from './permanent-data-jobs.mjs';

const MAX_BYTES = 2 * 1024 * 1024;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function detailTileAddress(zoom, x, y) {
  if (!Number.isInteger(zoom) || zoom < 8 || zoom > 14
    || !Number.isInteger(x) || !Number.isInteger(y)
    || x < 0 || x >= 2 ** (zoom + 1) || y < 0 || y >= 2 ** zoom) {
    throw RangeError('Detailed imagery tile address');
  }
  const step = 180 / 2 ** zoom;
  const latitude = 90 - (y + .5) * step;
  const longitude = -180 + (x + .5) * step;
  const tile = worldcoverOutputTileAt(latitude, longitude, zoom);
  if (tile.bounds.latMin < -60 || tile.bounds.latMax > 83) {
    throw RangeError('Detailed imagery source coverage');
  }
  return { tile, latitude, longitude, zoom };
}

/** One isolated CPU/network cooker, never on the HTTP/render event loop. */
export function cookDetailInWorker(address, root, signal) {
  return new Promise((resolveJob, reject) => {
    const worker = new Worker(new URL('./world-detail-cook-worker.mjs', import.meta.url),
      { workerData: { ...address, root }, execArgv: [] });
    let settled = false;
    function finish(error) {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      // Admission is not released until the actual worker has stopped.
      void worker.terminate().then(() => { if (error) reject(error); else resolveJob(); }, reject);
    }
    const abort = () => finish(signal.reason || Error('Detail preparation aborted'));
    worker.once('message', message => finish(message?.ok ? null : Error(message?.error || 'Detail preparation failed')));
    worker.once('error', finish);
    worker.once('exit', code => { if (!settled) finish(Error(`Detail worker exited ${code}`)); });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

/** Permanent assets plus a bounded, deduplicated preparation queue. No HTTP policy here. */
export function createWorldDetailStore({ root, cook = cookDetailInWorker,
  maxJobs = 16, deadlineMs = 210000, admission, createJobs = createPermanentDataJobs } = {}) {
  if (typeof root !== 'string' || !root || typeof cook !== 'function') throw TypeError('Detail store ports');
  root = resolve(root);
  admission ??= createDetailAdmission({ root });
  async function readPrepared(address) {
    const { tile } = address;
    const file = `tiles/${tile.zoom}/${tile.x}/${tile.y}.png`;
    let receipt;
    try {
      const path = join(root, file.replace(/\.png$/, '.json'));
      if ((await stat(path)).size > 65536) throw Error('Permanent detail receipt budget');
      receipt = JSON.parse(await readFile(path, 'utf8'));
    }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    if (receipt.version !== 1 || receipt.status !== 'complete-tile' || receipt.recipe !== ANNUAL_RECIPE
      || receipt.file !== file || JSON.stringify(receipt.tile) !== JSON.stringify(tile)
      || !Number.isSafeInteger(receipt.bytes) || receipt.bytes < 1 || receipt.bytes > MAX_BYTES
      || !/^[a-f0-9]{64}$/.test(receipt.sha256)) throw Error('Permanent detail receipt mismatch');
    if ((await stat(join(root, file))).size !== receipt.bytes) throw Error('Permanent detail asset size');
    const bytes = await readFile(join(root, file));
    if (bytes.length !== receipt.bytes || hash(bytes) !== receipt.sha256) throw Error('Permanent detail asset integrity');
    return { latitude: address.latitude, longitude: address.longitude, zoom: tile.zoom,
      key: tile.key, file, bytes: bytes.length, sha256: receipt.sha256 };
  }

  function addressFor(key) {
    const match = key.match(/^imagery\/(\d{1,2})\/(\d{1,5})\/(\d{1,5})$/);
    if (!match) throw RangeError('Detailed imagery key');
    const address = detailTileAddress(+match[1], +match[2], +match[3]);
    if (address.tile.key !== key) throw RangeError('Detailed imagery canonical key');
    return address;
  }
  const jobs = createJobs({
    readPrepared: key => readPrepared(addressFor(key)),
    refreshFailed: key => readPrepared(addressFor(key)),
    prepare: (key, signal) => cook(addressFor(key), root, signal),
    admission, maxJobs, deadlineMs,
  });
  return {
    request(zoom, x, y) { return jobs.request(detailTileAddress(zoom, x, y).tile.key); },
    async asset(zoom, x, y) {
      const entry = await jobs.asset(detailTileAddress(zoom, x, y).tile.key);
      return entry ? { entry, path: join(root, entry.file) } : null;
    },
    stats: jobs.stats, dispose: jobs.dispose,
  };
}
