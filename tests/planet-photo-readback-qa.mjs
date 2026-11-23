/**
 * Standalone browser QA: original vs opt-in workerPixelReadback composePlanetDetail.
 * Uses real ImageBitmap / OffscreenCanvas / module Worker. No production wiring.
 * Elapsed compose wall times are separate from RAF/main responsiveness samples.
 * Not GPU timing and not a FPS claim.
 */
import { composePlanetDetail } from '../env/browser/planet-detail-imagery.mjs';
import { extractImageBitmapPixels } from '../env/browser/planet-detail-compositor-worker.mjs';

const TILE = 512;
const ATLAS = 128;
const BITMAP_OPTS = Object.freeze({
  colorSpaceConversion: 'none',
  premultiplyAlpha: 'none',
});

/** Existing loader convention (build define or import.meta-relative module Worker URL). */
export function resolveCompositorWorkerUrl() {
  const injected = globalThis.__AIR_PLANET_COMPOSITOR_WORKER_URL__;
  if (typeof injected === 'string' && injected) return injected;
  return new URL('../env/browser/planet-detail-compositor-worker.mjs', import.meta.url).href;
}

function requireBrowserApis() {
  const missing = [];
  for (const name of ['OffscreenCanvas', 'createImageBitmap', 'Worker', 'ImageBitmap', 'ImageData']) {
    if (typeof globalThis[name] !== 'function' && typeof globalThis[name] !== 'object') missing.push(name);
  }
  if (missing.length) throw Error(`Browser APIs required: ${missing.join(', ')}`);
}

function parentBounds(index) {
  const row = Math.floor(index / 2);
  const col = index % 2;
  return {
    latMin: 40 + row * 1.0,
    latMax: 41 + row * 1.0,
    lonMin: 70 + col * 1.0,
    lonMax: 71 + col * 1.0,
  };
}

function detailBounds(index) {
  const row = Math.floor(index / 4);
  const col = index % 4;
  return {
    latMin: 40.15 + row * 0.85,
    latMax: 40.95 + row * 0.85,
    lonMin: 70.1 + col * 0.45,
    lonMax: 70.55 + col * 0.45,
  };
}

function paintFixture(ctx, { seed, alphaMode }) {
  const { width, height } = ctx.canvas;
  const image = ctx.createImageData(width, height);
  const data = image.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = (x * 3 + seed * 17 + y) & 255;
      data[i + 1] = (y * 5 + seed * 11 + x) & 255;
      data[i + 2] = (x ^ y ^ (seed * 13)) & 255;
      if (alphaMode === 'opaque') data[i + 3] = 255;
      else data[i + 3] = 48 + ((x * 7 + y * 3 + seed * 19) % 208);
    }
  }
  ctx.putImageData(image, 0, 0);
}

async function makeTileBitmap({ seed, alphaMode }) {
  const canvas = new OffscreenCanvas(TILE, TILE);
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!ctx) throw Error('sRGB OffscreenCanvas 2d unavailable');
  paintFixture(ctx, { seed, alphaMode });
  return createImageBitmap(canvas, BITMAP_OPTS);
}

async function fingerprint(image) {
  const pixels = extractImageBitmapPixels(image);
  let hash = 2166136261;
  for (let i = 0; i < pixels.length; i += 64) {
    hash ^= pixels[i];
    hash = Math.imul(hash, 16777619);
  }
  hash ^= pixels.length;
  return { byteLength: pixels.length, sampleHash: hash >>> 0, width: image.width, height: image.height };
}

function exactPixelDiff(a, b) {
  if (!(a instanceof Uint8ClampedArray) || !(b instanceof Uint8ClampedArray)) {
    throw TypeError('Pixel buffers must be Uint8ClampedArray');
  }
  if (a.length !== b.length) {
    return { equal: false, mismatchedBytes: Math.abs(a.length - b.length), firstIndex: 0, lengthA: a.length, lengthB: b.length };
  }
  let mismatchedBytes = 0;
  let firstIndex = -1;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      mismatchedBytes++;
      if (firstIndex < 0) firstIndex = i;
    }
  }
  return { equal: mismatchedBytes === 0, mismatchedBytes, firstIndex, lengthA: a.length, lengthB: b.length };
}

async function pixelsFromResult(bitmap) {
  if (!(bitmap instanceof ImageBitmap)) throw TypeError('composePlanetDetail must return ImageBitmap');
  return extractImageBitmapPixels(bitmap);
}

/** Sample main-thread RAF gaps; never treat these as GPU or compose cost. */
async function sampleRafGaps(count = 3) {
  const gaps = [];
  let previous = performance.now();
  for (let i = 0; i < count; i++) {
    await new Promise(resolve => requestAnimationFrame(resolve));
    const now = performance.now();
    gaps.push(now - previous);
    previous = now;
  }
  return gaps;
}

async function buildFourPlusEightFixtures() {
  const parents = [];
  const details = [];
  const before = [];
  for (let i = 0; i < 4; i++) {
    const image = await makeTileBitmap({ seed: i + 1, alphaMode: i % 2 === 0 ? 'opaque' : 'alpha' });
    parents.push(image);
    before.push(await fingerprint(image));
  }
  for (let i = 0; i < 8; i++) {
    const image = await makeTileBitmap({
      seed: 20 + i,
      alphaMode: i < 4 ? 'alpha' : 'opaque',
    });
    details.push({ tile: { bounds: detailBounds(i) }, image });
    before.push(await fingerprint(image));
  }
  const plan = {
    width: ATLAS,
    height: ATLAS,
    bounds: { latMin: 40, latMax: 42, lonMin: 70, lonMax: 72 },
    parentPlan: { tiles: Array.from({ length: 4 }, (_, i) => ({ tile: { bounds: parentBounds(i) } })) },
  };
  return { plan, parents, details, before };
}

async function assertOriginalsUsable(parents, details, before) {
  const residents = [...parents, ...details.map(d => d.image)];
  for (let i = 0; i < residents.length; i++) {
    const image = residents[i];
    if (typeof image.close !== 'function') throw Error('Resident missing close()');
    const after = await fingerprint(image);
    if (after.byteLength !== before[i].byteLength
      || after.sampleHash !== before[i].sampleHash
      || after.width !== before[i].width
      || after.height !== before[i].height) {
      throw Error(`Cache original ${i} changed or became unusable after compose`);
    }
  }
}

async function runFourPlusEightCase() {
  const { plan, parents, details, before } = await buildFourPlusEightFixtures();
  const rafBeforeMs = await sampleRafGaps(2);

  const originalStarted = performance.now();
  const originalBitmap = await composePlanetDetail(
    plan, parents, details, new AbortController().signal,
  );
  const originalElapsedMs = performance.now() - originalStarted;
  const originalPixels = await pixelsFromResult(originalBitmap);
  originalBitmap.close?.();

  const rafMidMs = await sampleRafGaps(2);

  const readbackStarted = performance.now();
  const readbackBitmap = await composePlanetDetail(
    plan, parents, details, new AbortController().signal,
    { workerPixelReadback: true },
  );
  const readbackElapsedMs = performance.now() - readbackStarted;
  const readbackPixels = await pixelsFromResult(readbackBitmap);
  readbackBitmap.close?.();

  const rafAfterMs = await sampleRafGaps(2);
  await assertOriginalsUsable(parents, details, before);

  const diff = exactPixelDiff(originalPixels, readbackPixels);
  for (const image of [...parents, ...details.map(d => d.image)]) image.close?.();

  return {
    name: '4+8-512-srgb-alpha-opaque',
    parents: 4,
    details: 8,
    tileSize: TILE,
    atlas: ATLAS,
    workerUrlConvention: resolveCompositorWorkerUrl(),
    pixelExact: diff.equal,
    pixelDiff: diff,
    composeElapsedMs: {
      original: originalElapsedMs,
      workerPixelReadback: readbackElapsedMs,
    },
    rafMainResponsivenessMs: {
      before: rafBeforeMs,
      between: rafMidMs,
      after: rafAfterMs,
      note: 'RAF gaps only; not GPU time, not FPS, not compose elapsed',
    },
    originalsUsableAfterBothPaths: true,
  };
}

async function runCancelCase() {
  const { plan, parents, details, before } = await buildFourPlusEightFixtures();
  const controller = new AbortController();
  const reason = { why: 'planet-photo-readback-qa-cancel' };
  const pending = composePlanetDetail(
    plan, parents, details, controller.signal,
    { workerPixelReadback: true },
  );
  // Abort after the call is admitted to the event loop so the worker path can start.
  await Promise.resolve();
  controller.abort(reason);

  let rejectValue = null;
  const cancelStarted = performance.now();
  try {
    await pending;
    throw Error('Cancel case expected rejection');
  } catch (error) {
    if (error?.message === 'Cancel case expected rejection') throw error;
    rejectValue = error;
  }
  const cancelElapsedMs = performance.now() - cancelStarted;
  const rejectMatchedReason = rejectValue === reason || rejectValue?.why === reason.why;

  await assertOriginalsUsable(parents, details, before);

  // Original path must still compose from the same residents after cancel.
  const recoverStarted = performance.now();
  const recovered = await composePlanetDetail(
    plan, parents, details, new AbortController().signal,
  );
  const recoverElapsedMs = performance.now() - recoverStarted;
  const recoveredPixels = await pixelsFromResult(recovered);
  recovered.close?.();
  if (recoveredPixels.length !== ATLAS * ATLAS * 4) {
    throw Error('Recovered original compose produced unexpected size');
  }

  const rafAfterCancelMs = await sampleRafGaps(2);
  for (const image of [...parents, ...details.map(d => d.image)]) image.close?.();

  return {
    name: 'cancel-workerPixelReadback-4+8',
    cancelled: true,
    rejectMatchedReason,
    rejectName: rejectValue?.name ?? typeof rejectValue,
    originalsUsableAfterCancel: true,
    originalComposeAfterCancelOk: true,
    composeElapsedMs: {
      cancelWait: cancelElapsedMs,
      originalRecover: recoverElapsedMs,
    },
    rafMainResponsivenessMs: {
      after: rafAfterCancelMs,
      note: 'RAF gaps only; not GPU time, not FPS, not compose elapsed',
    },
    workerUrlConvention: resolveCompositorWorkerUrl(),
  };
}

export async function runPlanetPhotoReadbackQa() {
  requireBrowserApis();
  const started = performance.now();
  const fourPlusEight = await runFourPlusEightCase();
  const cancel = await runCancelCase();
  const pass = fourPlusEight.pixelExact === true
    && fourPlusEight.originalsUsableAfterBothPaths === true
    && cancel.cancelled === true
    && cancel.originalsUsableAfterCancel === true
    && cancel.originalComposeAfterCancelOk === true;
  return {
    title: 'Planet photo worker-readback standalone browser QA',
    productionWiring: false,
    apis: ['ImageBitmap', 'OffscreenCanvas', 'module Worker', 'createImageBitmap'],
    workerUrl: resolveCompositorWorkerUrl(),
    evidenceKinds: {
      source: 'composePlanetDetail original vs workerPixelReadback:true',
      pixel: 'exact Uint8ClampedArray byte diff',
      timing: 'performance.now compose wall only',
      responsiveness: 'requestAnimationFrame gaps (not GPU/FPS)',
      gpu: 'not measured; no GPU claim',
    },
    cases: [fourPlusEight, cancel],
    pass,
    totalElapsedMs: performance.now() - started,
  };
}
