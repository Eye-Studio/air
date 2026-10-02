import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { validateSurfaceResults } from './liquid-surface-fixture.mjs';

const phases = ['clear', 'fit', 'build', 'reconstruct', 'publish'];
const scope = 'surface compute phases only; immutable snapshot; excludes fluid/view/readback/host';
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};

export function summarizeSurfaceTiming(fixtures, results) {
  // Timing cannot turn a numerically incorrect or partial publication into a pass.
  const numerical = validateSurfaceResults(fixtures, results);
  const cases = results.map((result, index) => {
    const timing = result.gpuTiming, fitted = fixtures[index].uniformWords[18] === 0x3f800000;
    const fail = () => { throw new Error(`${result.name}: invalid GPU timing contract`); };
    if (!timing || timing.unit !== 'ms' || timing.scope !== scope || timing.untimedWarmups !== 1
      || typeof timing.adapter !== 'string' || !timing.adapter.length
      || JSON.stringify(timing.phases) !== JSON.stringify(phases)
      || !Array.isArray(timing.samples) || !timing.samples.length || timing.samples.length > 100) fail();
    for (const sample of timing.samples) {
      if (!Array.isArray(sample) || sample.length !== phases.length) fail();
      for (let i = 0; i < sample.length; i++) {
        if (i === 1 && !fitted) { if (sample[i] !== null) fail(); }
        else if (typeof sample[i] !== 'number' || !Number.isFinite(sample[i]) || sample[i] < 0) fail();
      }
    }
    return {
      name: result.name, samples: timing.samples.length, adapter: timing.adapter,
      accepted: result.status[0] === 0,
      phaseMedianMs: Object.fromEntries(phases.map((phase, i) => [phase,
        i === 1 && !fitted ? null : median(timing.samples.map(sample => sample[i]))])),
      summedPhaseMedianMs: median(timing.samples.map(sample => sample.reduce((sum, ms) => sum + (ms ?? 0), 0))),
    };
  });
  return { scope, numerical, cases };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.length !== 4) throw new Error('liquid-surface-timing <fixtures.json> <results.json>');
  console.log(JSON.stringify(summarizeSurfaceTiming(
    JSON.parse(fs.readFileSync(process.argv[2])), JSON.parse(fs.readFileSync(process.argv[3]))), null, 2));
}
