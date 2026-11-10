import { composeGeographicImagery } from '../../engine/world/imagery-composite.mjs';
import { validateCompositeInput } from './planet-detail-compositor-port.mjs';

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

if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  globalThis.addEventListener('message', event => {
    try {
      if (event.data?.type !== 'compose') throw TypeError('Invalid compositor worker request');
      const input = event.data.input;
      const data = executeDetailComposite(input);
      globalThis.postMessage({ type: 'result', width: input.width, height: input.height, data }, [data.buffer]);
    } catch (error) {
      globalThis.postMessage({ type: 'error',
        name: ['Error', 'TypeError', 'RangeError'].includes(error?.name) ? error.name : 'Error',
        message: String(error?.message ?? error).slice(0, 2048) });
    }
  }, { once: true });
}
