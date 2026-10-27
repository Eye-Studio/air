import { parentPort, workerData } from 'node:worker_threads';
import { cookWorldcoverTile } from './cook-worldcover-tile.mjs';

try {
  await cookWorldcoverTile({ latitude: workerData.latitude, longitude: workerData.longitude,
    zoom: workerData.zoom, root: workerData.root, annualFallback: true });
  parentPort.postMessage({ ok: true });
} catch (error) { parentPort.postMessage({ ok: false, error: error.message }); }
