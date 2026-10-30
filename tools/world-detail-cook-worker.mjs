import { parentPort, workerData } from 'node:worker_threads';
import { cookWorldcoverTile } from './cook-worldcover-tile.mjs';

try {
  if (workerData.provider === 'swissimage-v1') {
    const { cookSwissimageTile } = await import('./cook-swissimage-tile.mjs');
    await cookSwissimageTile({ latitude: workerData.latitude, longitude: workerData.longitude,
      zoom: workerData.zoom, root: workerData.root });
  } else {
    if (workerData.provider !== undefined && workerData.provider !== 'worldcover-annual-v3') throw Error('Unknown imagery provider');
    await cookWorldcoverTile({ latitude: workerData.latitude, longitude: workerData.longitude,
      zoom: workerData.zoom, root: workerData.root, sourceRoot: workerData.sourceRoot, annualFallback: true });
  }
  parentPort.postMessage({ ok: true });
} catch (error) { parentPort.postMessage({ ok: false, error: error.message }); }
