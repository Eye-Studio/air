import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker as ThreadWorker } from 'node:worker_threads';
import { composeGeographicImagery } from '../engine/world/imagery-composite.mjs';
import { composeDetailInWorker, validateCompositeInput } from '../env/browser/planet-detail-compositor-port.mjs';
import {
  executeDetailComposite,
  executeDetailCompositeFromBitmaps,
  extractImageBitmapPixels,
} from '../env/browser/planet-detail-compositor-worker.mjs';

function fixture() {
  const tile = (bounds, index, detail = false) => {
    const data = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < 64; i++) data.set([
      (i * 17 + index * 33) & 255, (i * 31 + index * 7) & 255,
      (i * 13 + index * 41) & 255, detail ? [0, 128, 255][i % 3] : 255,
    ], i * 4);
    return { width: 8, height: 8, bounds, data };
  };
  return { width: 37, height: 35,
    bounds: { latMin: 40.123, latMax: 42.789, lonMin: 70.234, lonMax: 72.456 },
    parents: Array.from({ length: 4 }, (_, i) => tile({
      latMin: 40 + Math.floor(i / 2) * 1.5, latMax: 41.5 + Math.floor(i / 2) * 1.5,
      lonMin: 70 + (i % 2) * 1.5, lonMax: 71.5 + (i % 2) * 1.5,
    }, i)),
    details: [tile({ latMin: 40.3, latMax: 42.5, lonMin: 70.4, lonMax: 72.3 }, 5, true),
      tile({ latMin: 41.1, latMax: 42.2, lonMin: 71.1, lonMax: 72.2 }, 6, true)] };
}

function hostRows(plan) {
  const out = new Uint8ClampedArray(plan.width * plan.height * 4);
  const latStep = (plan.bounds.latMax - plan.bounds.latMin) / plan.height;
  for (let row = 0; row < plan.height; row += 16) {
    const height = Math.min(16, plan.height - row);
    out.set(composeGeographicImagery({ width: plan.width, height,
      bounds: { ...plan.bounds, latMax: plan.bounds.latMax - row * latStep,
        latMin: plan.bounds.latMax - (row + height) * latStep },
      parents: plan.parents, details: plan.details }), row * plan.width * 4);
  }
  return out;
}

class FakeWorker {
  listeners = new Map();
  terminated = 0;
  posts = [];
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  removeEventListener(type, listener) {
    if (this.listeners.get(type) === listener) this.listeners.delete(type);
  }
  postMessage(message, transfer) { this.posts.push({ message, transfer }); }
  terminate() { this.terminated++; }
  emit(type, event) { this.listeners.get(type)?.(event); }
}

function clean(worker) {
  assert.equal(worker.terminated, 1);
  assert.equal(worker.listeners.size, 0);
}

function installImageBitmap(t) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'ImageBitmap');
  class ImageBitmap {
    constructor(width, height, data) {
      this.width = width;
      this.height = height;
      this.data = data;
      this.closed = false;
    }
    close() { this.closed = true; }
  }
  Object.defineProperty(globalThis, 'ImageBitmap', {
    configurable: true, writable: true, value: ImageBitmap,
  });
  const canvas = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas');
  Object.defineProperty(globalThis, 'OffscreenCanvas', {
    configurable: true, writable: true, value: class {
      getContext() {
        return {
          drawImage(image) { this.image = image; },
          getImageData() { return { data: new Uint8ClampedArray(this.image.data) }; },
        };
      }
    },
  });
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, 'ImageBitmap', saved);
    else delete globalThis.ImageBitmap;
    if (canvas) Object.defineProperty(globalThis, 'OffscreenCanvas', canvas);
    else delete globalThis.OffscreenCanvas;
  });
  return ImageBitmap;
}

function bitmapFixture(ImageBitmap) {
  const input = fixture();
  return {
    width: input.width,
    height: input.height,
    bounds: input.bounds,
    parents: input.parents.map(layer => ({
      width: layer.width, height: layer.height, bounds: layer.bounds,
      image: new ImageBitmap(layer.width, layer.height, layer.data),
    })),
    details: input.details.map(layer => ({
      width: layer.width, height: layer.height, bounds: layer.bounds,
      image: new ImageBitmap(layer.width, layer.height, layer.data),
    })),
  };
}

test('actual worker thread matches exact host 16-row pixels and transfers snapshots', async () => {
  const input = fixture(), expected = hostRows(input);
  let terminated = 0;
  const workerUrl = new URL('../env/browser/planet-detail-compositor-worker.mjs', import.meta.url).href;
  const createWorker = () => {
    // Adapt Node to the actual browser worker entry, including its message handler.
    const thread = new ThreadWorker(`
      const { parentPort } = require('node:worker_threads');
      globalThis.WorkerGlobalScope = Object;
      globalThis.addEventListener = (type, listener) => {
        if (type === 'message') parentPort.once('message', data => listener({ data }));
      };
      globalThis.postMessage = (data, transfer) => parentPort.postMessage(data, transfer);
      import(${JSON.stringify(workerUrl)}).catch(error => { throw error; });
    `, { eval: true });
    const callbacks = new Map();
    return {
      addEventListener(type, listener) {
        const callback = type === 'message' ? data => listener({ data })
          : error => listener({ error });
        callbacks.set(listener, callback); thread.on(type, callback);
      },
      removeEventListener(type, listener) { thread.off(type, callbacks.get(listener)); callbacks.delete(listener); },
      postMessage: (message, transfer) => thread.postMessage(message, transfer),
      terminate() { terminated++; void thread.terminate(); },
    };
  };
  const pending = composeDetailInWorker(input, { createWorker });
  for (const layer of [...input.parents, ...input.details]) assert.equal(layer.data.byteLength, 0);
  const actual = await pending;
  assert.deepEqual(actual, expected);
  assert.equal(terminated, 1);
  assert.ok(new Set(actual).size > 32);
});

test('Node import is inert and exported executor matches host rows', () => {
  const input = fixture();
  assert.deepEqual(executeDetailComposite(input), hostRows(input));
  assert.equal(globalThis.onmessage, undefined);
  input.parents = input.parents.slice(0, 1);
  assert.throws(() => executeDetailComposite(input), /no geographic parent/);
});

test('success cleans listeners, transfers only layer buffers and ignores late events', async () => {
  const worker = new FakeWorker(), input = fixture();
  const abort = new AbortController();
  let added = 0, removed = 0;
  const signal = { get aborted() { return abort.signal.aborted; }, get reason() { return abort.signal.reason; },
    addEventListener(...args) { added++; abort.signal.addEventListener(...args); },
    removeEventListener(...args) { removed++; abort.signal.removeEventListener(...args); } };
  const pending = composeDetailInWorker(input, { signal, createWorker: () => worker });
  const post = worker.posts[0];
  assert.equal(post.transfer.length, 6);
  assert.deepEqual(post.transfer, [...input.parents, ...input.details].map(layer => layer.data.buffer));
  const late = worker.listeners.get('error');
  const data = hostRows(input);
  worker.emit('message', { data: { type: 'result', width: input.width, height: input.height, data } });
  assert.equal(await pending, data);
  abort.abort(new Error('late')); late({ error: new Error('late') });
  clean(worker); assert.equal(added, 1); assert.equal(removed, 1);
});

test('abort preserves exact reason, including already-aborted and construction abort', async () => {
  const reason = { why: 'cancel publication' };
  const controller = new AbortController(), worker = new FakeWorker();
  const pending = composeDetailInWorker(fixture(), { signal: controller.signal, createWorker: () => worker });
  controller.abort(reason);
  await assert.rejects(pending, error => error === reason); clean(worker);
  await assert.rejects(composeDetailInWorker(fixture(), {
    signal: controller.signal, createWorker: () => { assert.fail('must not construct'); },
  }), error => error === reason);
  const during = new AbortController(), another = new FakeWorker();
  await assert.rejects(composeDetailInWorker(fixture(), { signal: during.signal,
    createWorker() { during.abort(reason); return another; } }), error => error === reason);
  clean(another); assert.equal(another.posts.length, 0);
});

test('synchronous creation/post errors and worker error/messageerror propagate without retry', async () => {
  const failure = new Error('port failure');
  await assert.rejects(composeDetailInWorker(fixture(), { createWorker() { throw failure; } }),
    error => error === failure);
  for (const mode of ['post', 'error', 'messageerror']) {
    const worker = new FakeWorker();
    if (mode === 'post') worker.postMessage = () => { throw failure; };
    const pending = composeDetailInWorker(fixture(), { createWorker: () => worker });
    if (mode !== 'post') worker.emit(mode, { error: failure });
    await assert.rejects(pending, error => error === failure); clean(worker);
  }
});

test('malformed replies and serialized compositor failures reject and terminate', async () => {
  const input = fixture(), data = hostRows(input);
  for (const reply of [null, { type: 'result', width: 37, height: 35, data: new Uint8Array(data) },
    { type: 'result', width: 38, height: 35, data },
    { type: 'result', width: 37, height: 35, data: new Uint8ClampedArray(1) },
    { type: 'error', name: 'Error', message: 'x'.repeat(2049) }]) {
    const worker = new FakeWorker();
    const pending = composeDetailInWorker(fixture(), { createWorker: () => worker });
    worker.emit('message', { data: reply });
    await assert.rejects(pending, /Malformed/); clean(worker);
  }
  const worker = new FakeWorker();
  const pending = composeDetailInWorker(fixture(), { createWorker: () => worker });
  worker.emit('message', { data: { type: 'error', name: 'RangeError', message: 'bad coverage' } });
  await assert.rejects(pending, { name: 'RangeError', message: 'bad coverage' }); clean(worker);
});

test('bounded input validation rejects before creating a worker', async () => {
  const mutations = [p => { p.width = 1025; }, p => { p.bounds.latMax = Infinity; },
    p => { p.details = Array(9).fill(p.details[0]); }, p => { p.parents = []; },
    p => { p.parents = Array(1); }, p => { p.details = null; },
    p => { p.parents[0].data = new Float32Array(256); },
    p => { p.parents[0].data = new Uint8ClampedArray(new ArrayBuffer(260), 4); },
    p => { p.details[0].data = p.parents[0].data; },
    p => { p.edgeFeatherTexels = Infinity; }, p => { p.edgeFeatherTexels = null; }];
  for (const mutate of mutations) {
    const input = fixture(); mutate(input);
    await assert.rejects(composeDetailInWorker(input, { createWorker() { assert.fail('invalid input'); } }));
  }
});

test('finite deadline rejects and cleans the worker without waiting 30 seconds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const worker = new FakeWorker();
  const pending = composeDetailInWorker(fixture(), { createWorker: () => worker });
  const rejected = assert.rejects(pending, { name: 'TimeoutError' });
  t.mock.timers.tick(30000);
  await rejected; clean(worker);
});

test('pixel-readback validation bounds 4+8, transfers distinct clones, matches shared compose', async t => {
  const ImageBitmap = installImageBitmap(t);
  const bitmaps = bitmapFixture(ImageBitmap);
  const expected = hostRows(fixture());
  const validated = validateCompositeInput(bitmaps, { pixelReadback: true });
  assert.equal(validated.transfer.length, 6);
  assert.equal(validated.pixelReadback, true);
  assert.deepEqual(await executeDetailCompositeFromBitmaps(bitmaps), expected);
  assert.ok(validated.transfer.every(image => image.closed));

  const overDetails = bitmapFixture(ImageBitmap);
  overDetails.details = Array.from({ length: 9 }, () => overDetails.details[0]);
  assert.throws(() => validateCompositeInput(overDetails, { pixelReadback: true }), /Detail count/);
  const overParents = bitmapFixture(ImageBitmap);
  overParents.parents = Array.from({ length: 5 }, () => overParents.parents[0]);
  assert.throws(() => validateCompositeInput(overParents, { pixelReadback: true }), /Parent count/);
  const dup = bitmapFixture(ImageBitmap);
  dup.details[0].image = dup.parents[0].image;
  assert.throws(() => validateCompositeInput(dup, { pixelReadback: true }), /distinct transferable ImageBitmap/);
});

test('pixel-readback port transfers ImageBitmap lease and cancels without main fallback', async t => {
  const ImageBitmap = installImageBitmap(t);
  const worker = new FakeWorker();
  const input = bitmapFixture(ImageBitmap);
  const pending = composeDetailInWorker(input, { createWorker: () => worker, pixelReadback: true });
  const post = worker.posts[0];
  assert.equal(post.message.pixelReadback, true);
  assert.equal(post.transfer.length, 6);
  assert.deepEqual(post.transfer, [...input.parents, ...input.details].map(layer => layer.image));
  const data = hostRows(fixture());
  worker.emit('message', { data: { type: 'result', width: input.width, height: input.height, data } });
  assert.equal(await pending, data);
  clean(worker);

  const failing = new FakeWorker();
  const boom = bitmapFixture(ImageBitmap);
  const rejected = composeDetailInWorker(boom, { createWorker: () => failing, pixelReadback: true });
  failing.emit('message', { data: { type: 'error', name: 'Error', message: 'bitmap extract failed' } });
  await assert.rejects(rejected, { message: 'bitmap extract failed' });
  clean(failing);

  const reason = { why: 'cancel bitmap lease' };
  const controller = new AbortController();
  const cancelled = new FakeWorker();
  const lease = composeDetailInWorker(bitmapFixture(ImageBitmap), {
    signal: controller.signal, createWorker: () => cancelled, pixelReadback: true,
  });
  controller.abort(reason);
  await assert.rejects(lease, error => error === reason);
  clean(cancelled);
});

test('partial bitmap extract closes remaining transferred clones', async t => {
  const ImageBitmap = installImageBitmap(t);
  const input = bitmapFixture(ImageBitmap);
  let draws = 0;
  Object.defineProperty(globalThis, 'OffscreenCanvas', {
    configurable: true, writable: true, value: class {
      getContext() {
        return {
          drawImage(image) {
            if (++draws === 2) throw Error('extract boom');
            this.image = image;
          },
          getImageData() { return { data: new Uint8ClampedArray(this.image.data) }; },
        };
      }
    },
  });
  await assert.rejects(executeDetailCompositeFromBitmaps(input), /extract boom/);
  assert.ok(input.parents.every(layer => layer.image.closed));
  assert.ok(input.details.every(layer => layer.image.closed));
});
