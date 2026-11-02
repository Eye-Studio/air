import { parentPort } from 'node:worker_threads';

// Exercise the actual browser worker module, not a duplicate planning function.
globalThis.self = {
  addEventListener(type, listener) {
    if (type !== 'message') throw Error('Unexpected worker event');
    parentPort.on('message', data => listener({ data }));
  },
  postMessage(data, transfer = []) { parentPort.postMessage(data, transfer); },
};
await import('../env/browser/planet-mesh-scene-worker.mjs');
