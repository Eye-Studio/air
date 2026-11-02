import { parentPort, workerData } from 'node:worker_threads';

// Exercise the actual browser worker module, not a duplicate planning function.
globalThis.self = {
  addEventListener(type, listener) {
    if (type !== 'message') throw Error('Unexpected worker event');
    parentPort.on('message', data => listener({ data }));
  },
  postMessage(data, transfer = []) {
    parentPort.postMessage(data, transfer);
    if (workerData?.reportTransfers && transfer.length)
      parentPort.postMessage({ transferReceipt: { id: data.id, buffers: transfer.length, detached: transfer.every(b => b.byteLength === 0) } });
  },
};
await import('../env/browser/planet-mesh-scene-worker.mjs');
