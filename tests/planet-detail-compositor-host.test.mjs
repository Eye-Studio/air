import test from 'node:test';
import assert from 'node:assert/strict';
import {composePlanetDetail} from '../env/browser/planet-detail-imagery.mjs';
import {
  executeDetailComposite,
  executeDetailCompositeFromBitmaps,
  extractImageBitmapPixels,
} from '../env/browser/planet-detail-compositor-worker.mjs';

function installGlobals(t, extras = {}) {
  const saved = new Map();
  const install = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  t.after(() => {
    for (const [key, value] of saved) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  });
  class ImageBitmap {
    constructor(width, height, data) {
      this.width = width;
      this.height = height;
      this.data = data;
      this.closed = false;
    }
    close() {
      this.closed = true;
    }
  }
  install('ImageBitmap', ImageBitmap);
  install('OffscreenCanvas', class {
    getContext() {
      return {
        drawImage(image) { this.image = image; },
        getImageData() { return { data: new Uint8ClampedArray(this.image.data) }; },
      };
    }
  });
  install('ImageData', class {
    constructor(data, width, height) { Object.assign(this, { data, width, height }); }
  });
  for (const [key, value] of Object.entries(extras)) install(key, value);
  return { install, ImageBitmap };
}

test('browser host transfers fresh snapshots, publishes identical pixels and never closes residents', async t => {
  const { install } = installGlobals(t);
  let terminated = 0, created = 0, bitmaps = 0;
  const transferred = [];
  class TestWorker {
    listeners = new Map();
    constructor(url, options) {
      created++;
      assert.equal(options.type, 'module');
      assert.match(String(url), /planet-detail-compositor-worker\.mjs$/);
    }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener(type) { this.listeners.delete(type); }
    terminate() { terminated++; }
    postMessage(message, transfer) {
      transferred.push(...transfer);
      const copy = structuredClone(message, { transfer });
      queueMicrotask(() => this.listeners.get('message')?.({
        data: {
          type: 'result', width: copy.input.width, height: copy.input.height,
          data: executeDetailComposite(copy.input),
        },
      }));
    }
  }
  install('Worker', TestWorker);
  install('createImageBitmap', async image => { bitmaps++; return image; });
  install('EngineBootProgress', { yieldTask() { throw Error('Worker must not compose rows on main thread'); } });
  const bounds = { latMin: 40, latMax: 41, lonMin: 70, lonMax: 71 };
  const pixels = new Uint8ClampedArray(512 * 512 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = (i >> 2) % 256; pixels[i + 1] = (i >> 10) % 256; pixels[i + 2] = 71; pixels[i + 3] = 255;
  }
  const before = pixels.slice();
  const parent = {
    width: 512, height: 512, data: pixels,
    close() { assert.fail('Resident bitmap must remain owned by cache'); },
  };
  const plan = { width: 37, height: 35, bounds, parentPlan: { tiles: [{ tile: { bounds } }] } };
  const expected = executeDetailComposite({
    width: 37, height: 35, bounds,
    parents: [{ width: 512, height: 512, bounds, data: pixels }], details: [],
  });
  const result = await composePlanetDetail(plan, [parent], [], new AbortController().signal);
  assert.deepEqual(result.data, expected);
  assert.deepEqual(pixels, before);
  assert.equal(created, 1);
  assert.equal(terminated, 1);
  assert.equal(bitmaps, 1);
  assert.equal(transferred.length, 1);
  assert.equal(transferred[0].byteLength, 0);
});

test('opt-in worker pixel readback clones residents, transfers clones only, matches shared compose bytes', async t => {
  const { install, ImageBitmap } = installGlobals(t);
  let terminated = 0, created = 0, published = 0;
  const transferred = [];
  const closedClones = [];
  class TestWorker {
    listeners = new Map();
    constructor() { created++; }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener(type) { this.listeners.delete(type); }
    terminate() { terminated++; }
    postMessage(message, transfer) {
      assert.equal(message.pixelReadback, true);
      transferred.push(...transfer);
      for (const image of transfer) assert.equal(image.closed, false);
      queueMicrotask(async () => {
        const data = await executeDetailCompositeFromBitmaps(message.input);
        this.listeners.get('message')?.({
          data: { type: 'result', width: message.input.width, height: message.input.height, data },
        });
      });
    }
  }
  install('Worker', TestWorker);
  install('createImageBitmap', async (image, options) => {
    assert.deepEqual(options, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    if (image instanceof ImageData) {
      published++;
      return image;
    }
    const clone = new ImageBitmap(image.width, image.height, new Uint8ClampedArray(image.data));
    const close = clone.close.bind(clone);
    clone.close = () => { closedClones.push(clone); close(); };
    return clone;
  });
  install('EngineBootProgress', { yieldTask() { throw Error('Opt-in readback must not use main strip fallback'); } });
  const bounds = { latMin: 40, latMax: 41, lonMin: 70, lonMax: 71 };
  const pixels = new Uint8ClampedArray(512 * 512 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = (i >> 2) % 256; pixels[i + 1] = (i >> 10) % 256; pixels[i + 2] = 19; pixels[i + 3] = 255;
  }
  const before = pixels.slice();
  const parent = new ImageBitmap(512, 512, pixels);
  parent.close = () => { assert.fail('Cache original must not close'); };
  const plan = { width: 37, height: 35, bounds, parentPlan: { tiles: [{ tile: { bounds } }] } };
  const expected = executeDetailComposite({
    width: 37, height: 35, bounds,
    parents: [{ width: 512, height: 512, bounds, data: extractImageBitmapPixels(parent) }],
    details: [],
  });
  const result = await composePlanetDetail(plan, [parent], [], new AbortController().signal, {
    workerPixelReadback: true,
  });
  assert.deepEqual(result.data, expected);
  assert.deepEqual(pixels, before);
  assert.equal(created, 1);
  assert.equal(terminated, 1);
  assert.equal(published, 1);
  assert.equal(transferred.length, 1);
  assert.equal(transferred[0] instanceof ImageBitmap, true);
  assert.notEqual(transferred[0], parent);
  assert.equal(closedClones.length, 1);
  assert.equal(closedClones[0], transferred[0]);
});

test('opt-in partial clone failure closes made clones and never admits a worker', async t => {
  const { install, ImageBitmap } = installGlobals(t);
  let created = 0, attempts = 0;
  const closed = [];
  install('Worker', class {
    constructor() { created++; }
  });
  install('createImageBitmap', async (image) => {
    if (attempts === 1) throw Error('clone boom');
    attempts++;
    const clone = new ImageBitmap(image.width, image.height, new Uint8ClampedArray(image.data));
    const close = clone.close.bind(clone);
    clone.close = () => { closed.push(clone); close(); };
    return clone;
  });
  const bounds = { latMin: 40, latMax: 41, lonMin: 70, lonMax: 71 };
  const mk = () => new ImageBitmap(512, 512, new Uint8ClampedArray(512 * 512 * 4));
  const parents = [mk(), mk()];
  for (const parent of parents) parent.close = () => assert.fail('original');
  const plan = {
    width: 8, height: 8, bounds,
    parentPlan: { tiles: [{ tile: { bounds } }, { tile: { bounds } }] },
  };
  await assert.rejects(composePlanetDetail(plan, parents, [], new AbortController().signal, {
    workerPixelReadback: true,
  }), /clone boom/);
  assert.equal(created, 0);
  assert.equal(closed.length, 1);
});

test('admitted worker pixel-readback failure does not fall back to main-thread compose', async t => {
  const { install, ImageBitmap } = installGlobals(t);
  let yields = 0, terminated = 0;
  class TestWorker {
    listeners = new Map();
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    removeEventListener(type) { this.listeners.delete(type); }
    terminate() { terminated++; }
    postMessage() {
      queueMicrotask(() => this.listeners.get('message')?.({
        data: { type: 'error', name: 'Error', message: 'admitted readback failed' },
      }));
    }
  }
  install('Worker', TestWorker);
  install('createImageBitmap', async (image) => {
    if (image instanceof ImageData) assert.fail('must not publish after admitted failure');
    return new ImageBitmap(image.width, image.height, new Uint8ClampedArray(image.data));
  });
  install('EngineBootProgress', { async yieldTask() { yields++; } });
  const bounds = { latMin: 40, latMax: 41, lonMin: 70, lonMax: 71 };
  const parent = new ImageBitmap(512, 512, new Uint8ClampedArray(512 * 512 * 4));
  parent.close = () => assert.fail('original');
  const plan = { width: 8, height: 8, bounds, parentPlan: { tiles: [{ tile: { bounds } }] } };
  await assert.rejects(composePlanetDetail(plan, [parent], [], new AbortController().signal, {
    workerPixelReadback: true,
  }), { message: 'admitted readback failed' });
  assert.equal(yields, 0);
  assert.equal(terminated, 1);
});
