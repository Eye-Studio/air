import {createHash} from 'node:crypto';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';

const sequence = [false, true, true, false, false, true];
const names = ['lit', 'idle'];
const passes = ['pro-trace', 'direct-tiled-light-transport', 'specular-tiled-light-transport',
  'pro-atmosphere', 'rigid-pro-surface', 'pro-output', 'post-pass-0', 'beginRenderPass'];
const imageBytes = 1024 * 640 * 4;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
function requireThat(condition, path) {
  if (!condition) throw new TypeError(`Invalid paired Rocket RHI protocol: ${path}`);
}
const finiteMs = value => Number.isFinite(value) && value >= 0;
function arrayOf(value, count, path) {
  requireThat(Array.isArray(value) && value.length === count, path);
}
function summarize(gpu, cpu, counters) {
  return {
    measuredFrames: gpu.length,
    gpu: summarizeMs(gpu.map(x => x.gpuFrameMs)),
    passes: Object.fromEntries(passes.map(p => [p, summarizeMs(gpu.map(x => x.gpuPassMs[p]))])),
    cpuSubmit: summarizeMs(cpu.map(x => x.submitMs)),
    fenced: summarizeMs(cpu.map(x => x.fencedMs)),
    uploadBytesPerMeasuredFrame: [...new Set(counters.map(x => x.writeBufferBytes))],
  };
}

/** Pure raw-evidence validation; no IO, GPU execution, or trust in claimed gates.
 * Ratios are candidate/baseline; the performance gate allows at most 5% regression.
 * A zero baseline has ratio 1 for zero/zero, otherwise null (gate fails).
 */
export function validatePairedRocketRhi(report, images) {
  requireThat(report?.schema === 1, 'schema must be 1');
  arrayOf(report.sequence, 6, 'sequence length');
  arrayOf(report.cohorts, 6, 'cohorts length');
  for (let i = 0; i < 6; i++) requireThat(report.sequence[i] === sequence[i], `sequence[${i}] ABBAAB`);
  arrayOf(report.errors, 0, 'errors must be empty');
  arrayOf(report.diagnostics, 0, 'diagnostics must be empty');
  requireThat(images && typeof images === 'object', 'images map');
  const reference = {};
  const raw = Object.fromEntries(['baseline', 'candidate'].map(v => [v,
    Object.fromEntries(names.map(n => [n, {gpu: [], cpu: [], counters: []}]))]));
  const cohorts = [];
  for (const [i, cohort] of report.cohorts.entries()) {
    const path = `cohorts[${i}]`;
    requireThat(cohort?.index === i && cohort.localShadowQueries === sequence[i], `${path} index/variant`);
    requireThat(cohort.ready?.core?.state === 'ready', `${path} core readiness`);
    requireThat(cohort.ready?.reflection?.base === 'ready' && cohort.ready.reflection.baseError === null,
      `${path} reflection readiness/baseError`);
    requireThat(cohort.ready?.gpuTiming?.available === true, `${path} GPU timing readiness`);
    arrayOf(cohort.states, 2, `${path} states length`);
    const seen = new Set();
    const states = [];
    for (const state of cohort.states) {
      const name = state?.name;
      requireThat(names.includes(name) && !seen.has(name), `${path} unique lit/idle states`);
      seen.add(name);
      const label = `${path}.${name}`;
      arrayOf(state.gpu, 40, `${label} GPU samples (12 warm + 28 measured)`);
      arrayOf(state.cpu, 28, `${label} CPU samples`);
      arrayOf(state.counters, 28, `${label} counters`);
      for (const [frame, sample] of state.gpu.entries()) {
        requireThat(sample?.gpuPassTruncated === false && finiteMs(sample.gpuFrameMs), `${label}.gpu[${frame}] frame/truncated`);
        requireThat(sample.gpuPassMs && typeof sample.gpuPassMs === 'object', `${label}.gpu[${frame}] passes`);
        for (const pass of passes) requireThat(finiteMs(sample.gpuPassMs[pass]), `${label}.gpu[${frame}].${pass}`);
        for (const [pass, ms] of Object.entries(sample.gpuPassMs)) requireThat(finiteMs(ms), `${label}.gpu[${frame}].${pass}`);
      }
      for (const sample of state.cpu) requireThat(finiteMs(sample?.submitMs) && finiteMs(sample?.fencedMs), `${label} CPU milliseconds`);
      for (const c of state.counters) {
        requireThat(c?.buffers === 0 && c.textures === 0 && c.writeTextureCalls === 0, `${label} resource churn`);
        requireThat(Number.isSafeInteger(c.writeBufferBytes) && c.writeBufferBytes >= 0, `${label} writeBufferBytes`);
      }
      const imageName = `paired-${i}-${name}`;
      requireThat(state.image?.name === imageName, `${label} image name`);
      const bytes = images[imageName];
      requireThat(Buffer.isBuffer(bytes) && bytes.length === imageBytes, `${label} RGBA 1024x640`);
      requireThat(sha256(bytes) === state.image.sha256, `${label} image sha256`);
      let energy = 0;
      for (let p = 0; p < bytes.length; p += 4) energy += bytes[p] + bytes[p + 1] + bytes[p + 2];
      requireThat(energy > 0, `${label} nonblack RGB`);
      if (reference[name]) requireThat(bytes.equals(reference[name]), `${label} image parity`);
      else reference[name] = bytes;
      const measured = state.gpu.slice(12);
      const aggregate = raw[cohort.localShadowQueries ? 'candidate' : 'baseline'][name];
      aggregate.gpu.push(...measured);
      aggregate.cpu.push(...state.cpu);
      aggregate.counters.push(...state.counters);
      states.push({name, ...summarize(measured, state.cpu, state.counters)});
    }
    cohorts.push({index: i, localShadowQueries: cohort.localShadowQueries, states});
  }
  let changedPixels = 0;
  for (let p = 0; p < imageBytes; p += 4) {
    if (reference.lit[p] !== reference.idle[p] || reference.lit[p + 1] !== reference.idle[p + 1] ||
        reference.lit[p + 2] !== reference.idle[p + 2]) changedPixels++;
  }
  requireThat(changedPixels > 100, 'lit/idle headlamp witness must change >100 RGB pixels');
  const variants = Object.fromEntries(Object.entries(raw).map(([v, states]) => [v,
    Object.fromEntries(names.map(n => [n, summarize(states[n].gpu, states[n].cpu, states[n].counters)]))]));
  const ratios = Object.fromEntries(names.map(name => {
    const a = variants.baseline[name].gpu, b = variants.candidate[name].gpu;
    const ratio = (x, y) => x === 0 ? (y === 0 ? 1 : null) : y / x;
    const median = ratio(a.medianMs, b.medianMs), p95 = ratio(a.p95Ms, b.p95Ms);
    return [name, {median, p95, withinFivePercent: median !== null && p95 !== null && median <= 1.05 && p95 <= 1.05}];
  }));
  return {schema: 1, sequence: sequence.slice(), cohorts, variants, ratios, changedPixels,
    gates: {protocolValid: true, imageParity: true, headlampWitness: true, zeroMeasuredResourceChurn: true,
      performanceWithinFivePercent: names.every(n => ratios[n].withinFivePercent)},
    limits: 'Validates supplied raw evidence only; cannot authenticate production execution, target 512x320, scene settings, or independent readbacks. Not release acceptance or browser FPS.'};
}
