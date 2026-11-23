import { composeGeographicImagery } from '../../engine/world/imagery-composite.mjs';
import { validateCompositeInput } from './planet-detail-compositor-port.mjs';

/** Same sRGB/straight-alpha OffscreenCanvas extraction used on the default host path. */
export function extractImageBitmapPixels(image) {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  if (!context) throw Error('Detailed imagery pixel reader unavailable');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data;
}

function closeBitmap(image) {
  try { image?.close?.(); } catch { /* Neutered or already-closed clones must not mask the cause. */ }
}

/** Preserve host row-bound arithmetic exactly, rather than a single atlas call. */
export function executeDetailComposite(input) {
  const { input: plan } = validateCompositeInput(input);
  const data = new Uint8ClampedArray(plan.width * plan.height * 4);
  const latStep = (plan.bounds.latMax - plan.bounds.latMin) / plan.height;
  for (let row = 0; row < plan.height; row += 16) {
    const height = Math.min(16, plan.height - row);
    const rows = composeGeographicImagery({ width: plan.width, height,
      bounds: { ...plan.bounds, latMax: plan.bounds.latMax - row * latStep,
        latMin: plan.bounds.latMax - (row + height) * latStep },
      parents: plan.parents, details: plan.details, edgeFeatherTexels: plan.edgeFeatherTexels });
    data.set(rows, row * plan.width * 4);
  }
  return data;
}

export async function executeDetailCompositeFromBitmaps(input) {
  const { input: plan } = validateCompositeInput(input, { pixelReadback: true });
  // One transfer lease for all clones: any failure must close parents and details.
  const leased = [...plan.parents, ...plan.details].map(layer => layer.image);
  const closed = new Set();
  const release = () => {
    for (const image of leased) {
      if (closed.has(image)) continue;
      closeBitmap(image);
      closed.add(image);
    }
  };
  try {
    const parents = [];
    for (const layer of plan.parents) {
      const data = extractImageBitmapPixels(layer.image);
      closeBitmap(layer.image);
      closed.add(layer.image);
      parents.push({ width: layer.width, height: layer.height, bounds: layer.bounds, data });
    }
    const details = [];
    for (const layer of plan.details) {
      const data = extractImageBitmapPixels(layer.image);
      closeBitmap(layer.image);
      closed.add(layer.image);
      details.push({ width: layer.width, height: layer.height, bounds: layer.bounds, data });
    }
    return executeDetailComposite({
      width: plan.width, height: plan.height, bounds: plan.bounds,
      parents, details, edgeFeatherTexels: plan.edgeFeatherTexels,
    });
  } catch (error) {
    release();
    throw error;
  }
}

if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  globalThis.addEventListener('message', event => {
    const reply = (type, payload, transfer = []) => {
      globalThis.postMessage({ type, ...payload }, transfer);
    };
    const fail = error => {
      reply('error', {
        name: ['Error', 'TypeError', 'RangeError'].includes(error?.name) ? error.name : 'Error',
        message: String(error?.message ?? error).slice(0, 2048),
      });
    };
    const run = async () => {
      if (event.data?.type !== 'compose') throw TypeError('Invalid compositor worker request');
      const input = event.data.input;
      const data = event.data.pixelReadback
        ? await executeDetailCompositeFromBitmaps(input)
        : executeDetailComposite(input);
      reply('result', { width: input.width, height: input.height, data }, [data.buffer]);
    };
    Promise.resolve().then(run).catch(fail);
  }, { once: true });
}
