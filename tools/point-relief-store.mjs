import { readFile, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { pointReliefRegion, POINT_RELIEF_REGION_RECIPE } from '../engine/terrain/point-relief-demand.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPermanentDataJobs } from './permanent-data-jobs.mjs';
import { createDetailAdmission } from './world-detail-admission.mjs';

const BYTES = 513 * 513 * 4;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function fromKey(key) {
  const match = typeof key === 'string' && key.match(/^terrain\/16\/(\d{1,4})\/(\d{1,4})$/);
  if (!match) throw RangeError('Point relief region key');
  const plan = pointReliefRegion(+match[1], +match[2]);
  if (key !== plan.key) throw RangeError('Point relief canonical key');
  return plan;
}

export { preparePointReliefRegion } from './prepare-point-relief-region.mjs';

export function preparePointReliefInWorker(plan, root, signal) {
  return new Promise((resolveJob, reject) => {
    const worker = new Worker(new URL('./point-relief-worker.mjs', import.meta.url),
      { workerData: { plan, root }, execArgv: [] });
    let settled = false;
    const finish = error => {
      if (settled) return; settled = true;
      signal.removeEventListener('abort', abort);
      void worker.terminate().then(() => error ? reject(error) : resolveJob(), reject);
    };
    const abort = () => finish(signal.reason || Error('Point relief preparation aborted'));
    worker.once('message', result => {
      const error = result?.ok ? null : Error(result?.error || 'Point relief preparation failed');
      if (error && result?.code === 'AIR_POINT_SOURCE_ABSENT') error.code = result.code;
      finish(error);
    });
    worker.once('error', finish);
    worker.once('exit', code => { if (!settled) finish(Error(`Point relief worker exited ${code}`)); });
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

export function createPointReliefStore({ root, prepare = preparePointReliefInWorker,
  admission, maxJobs = 16, deadlineMs = 210000, createJobs = createPermanentDataJobs } = {}) {
  if (typeof root !== 'string' || !root || typeof prepare !== 'function') throw TypeError('Point relief store ports');
  root = resolve(root); admission ??= createDetailAdmission({ root });
  async function readPrepared(key) {
    const plan = fromKey(key), path = join(root, plan.file.replace(/\.bin$/, '.json'));
    let entry;
    try {
      if ((await stat(path)).size > 16384) throw Error('Point relief receipt budget');
      entry = JSON.parse(await readFile(path, 'utf8'));
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    if (entry.version !== 1 || entry.status !== 'complete-point-region' || entry.recipe !== POINT_RELIEF_REGION_RECIPE
      || entry.key !== plan.key || entry.file !== plan.file || entry.latitude !== plan.latitude || entry.longitude !== plan.longitude
      || entry.resolution !== 30 || entry.width !== 513 || entry.height !== 513 || entry.bytes !== BYTES
      || !/^[a-f0-9]{64}$/.test(entry.sha256) || (await stat(join(root, plan.file))).size !== BYTES) {
      throw Error('Point relief receipt mismatch');
    }
    const bytes = await readFile(join(root, plan.file));
    if (bytes.length !== BYTES || hash(bytes) !== entry.sha256) throw Error('Point relief permanent integrity');
    const field = createPointHeightField(bytes, entry);
    if (field.minimum !== entry.minimum || field.maximum !== entry.maximum
      || field.maximumNeighborDelta.some((v, i) => v !== entry.maximumNeighborDelta?.[i])) throw Error('Point relief bounds mismatch');
    return entry;
  }
  const absent = new Set();
  const jobs = createJobs({ readPrepared, refreshFailed: readPrepared,
    async prepare(key, signal) {
      try { await prepare(fromKey(key), root, signal); absent.delete(key); }
      catch (error) {
        if (!signal.aborted && error.code === 'AIR_POINT_SOURCE_ABSENT') {
          absent.add(key);
          while (absent.size > maxJobs) absent.delete(absent.values().next().value);
        }
        throw error;
      }
    }, admission, maxJobs, deadlineMs });
  return {
    async request(x, y) {
      const key = pointReliefRegion(x, y).key, state = await jobs.request(key);
      return state.status === 'failed' && absent.has(key)
        ? { status: 'unavailable', key, reason: 'source-coverage' } : state;
    },
    async asset(x, y) {
      const entry = await jobs.asset(pointReliefRegion(x, y).key);
      return entry ? { entry, path: join(root, entry.file) } : null;
    }, stats: jobs.stats, dispose: jobs.dispose,
  };
}
