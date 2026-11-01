import { parentPort, workerData } from 'node:worker_threads';
import { preparePointReliefRegion } from './prepare-point-relief-region.mjs';
try {
  await preparePointReliefRegion(workerData.plan, workerData.root);
  parentPort.postMessage({ ok: true });
} catch (error) { parentPort.postMessage({ ok: false, error: error.message,
  ...(error.code === 'AIR_POINT_SOURCE_ABSENT' ? { code: error.code } : {}) }); }
