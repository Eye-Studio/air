import test from 'node:test';
import assert from 'node:assert/strict';
import { composePlanetDetail } from '../env/browser/planet-detail-imagery.mjs';
import { composeGeographicImagery } from '../engine/world/imagery-composite.mjs';

function fixture(t, yieldTask) {
  const saved = new Map();
  const install = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  t.after(() => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  install('OffscreenCanvas', class {
    getContext() { return { drawImage(image) { this.image = image; },
      getImageData() { return { data: this.image.data }; } }; }
  });
  install('ImageData', class {
    constructor(data, width, height) { Object.assign(this, { data, width, height }); }
  });
  let bitmaps = 0;
  install('createImageBitmap', async image => { bitmaps++; return image; });
  install('EngineBootProgress', { yieldTask });
  install('setTimeout', () => { throw Error('Timer-based compositor yield'); });
  const bounds = { latMin: 10, latMax: 11, lonMin: 20, lonMax: 21 };
  const data = new Uint8ClampedArray(512 * 512 * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 31; data[i + 1] = 97; data[i + 2] = 173; data[i + 3] = 255;
  }
  const plan = { width: 8, height: 33, bounds, parentPlan: { tiles: [{ tile: { bounds } }] } };
  return { plan, parent: { width: 512, height: 512, data }, bitmaps: () => bitmaps,
    setTimer: value => Object.defineProperty(globalThis, 'setTimeout', { configurable: true, writable: true, value }) };
}

test('photo compositor uses the host task scheduler, not nested timer pauses', async t => {
  let yields = 0;
  const f = fixture(t, async () => { yields++; });
  const result = await composePlanetDetail(f.plan, [f.parent], [], new AbortController().signal);
  assert.equal(yields, 3, 'one cooperative task boundary per sixteen rows');
  assert.equal(f.bitmaps(), 1);
  const reference = composeGeographicImagery({ width: 8, height: 33, bounds: f.plan.bounds,
    parents: [{ width: 512, height: 512, bounds: f.plan.bounds, data: f.parent.data }], details: [] });
  assert.deepEqual(result.data, reference, 'scheduler selection cannot change photographic pixels');
});

test('camera cancellation at a task boundary prevents remaining rows and bitmap publication', async t => {
  const controller = new AbortController(), reason = Error('camera moved');
  let yields = 0;
  const f = fixture(t, async () => { if (++yields === 2) controller.abort(reason); });
  await assert.rejects(composePlanetDetail(f.plan, [f.parent], [], controller.signal), error => error === reason);
  assert.equal(yields, 2); assert.equal(f.bitmaps(), 0);
});

test('host task scheduling errors are publication errors, not silently replaced by timers', async t => {
  const reason = Error('host scheduler unavailable');
  const f = fixture(t, async () => { throw reason; });
  await assert.rejects(composePlanetDetail(f.plan, [f.parent], [], new AbortController().signal), error => error === reason);
  assert.equal(f.bitmaps(), 0);
});

test('standalone compositor retains a real task-boundary fallback without the boot host', async t => {
  const timer = globalThis.setTimeout;
  const f = fixture(t, undefined);
  let timers = 0;
  f.setTimer((callback, delay) => { timers++; return timer(callback, delay); });
  const result = await composePlanetDetail(f.plan, [f.parent], [], new AbortController().signal);
  assert.equal(timers, 3); assert.equal(f.bitmaps(), 1);
  assert.equal(result.width, 8); assert.equal(result.height, 33);
});
