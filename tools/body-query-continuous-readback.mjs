import { coreGridPoison } from './relief-core-grid-cases.mjs';

const repeats = 64, capNs = 120000000000n;
const check = (ok, text) => { if (!ok) throw TypeError(`Continuous body queries: ${text}`); };
const owned = b => Buffer.isBuffer(b) && !(b.buffer instanceof SharedArrayBuffer);
const sortNs = values => [...values].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
function medianTwice(window) {
  if (window.some(v => v === 0n)) return null;
  const sorted = sortNs(window);
  return sorted[7] + sorted[8];
}

/** Fixed workload readback checks, not runtime attestation or frame/FPS evidence. */
export function analyzeContinuousBodyQueries({ expected, outputs, timing, hostQueueFenceMs } = {}) {
  check(owned(expected) && expected.length >= 4 && expected.length % 4 === 0
    && expected.length <= 65536 * 4, 'bounded owned canonical root bytes required');
  const count = expected.length / 4;
  for (let i = 0; i < count; i++) {
    const root = expected.readFloatLE(i * 4);
    check(Number.isFinite(root) && (root === -1 || root >= 0), 'finite canonical root or exact -1 miss required');
  }
  check(Array.isArray(outputs) && outputs.length === repeats
    && Array.from(outputs).every(b => owned(b) && b.length === expected.length + 16), 'exact dense 64-output set required');
  const poison = coreGridPoison(16);
  for (const output of outputs) check(output.subarray(0, expected.length).equals(expected)
    && output.subarray(expected.length).equals(poison), 'root identity or four-record tail poison differs');
  check(owned(timing) && timing.length === repeats * 16, 'exact owned 64-pair timestamp packet required');
  check(Number.isFinite(hostQueueFenceMs) && hostQueueFenceMs > 0 && hostQueueFenceMs <= 120000,
    'finite positive bounded host queue-fence wall required');

  let previous = 0n, first = 0n, aggregate = 0n;
  const durations = [], rows = [];
  for (let index = 0; index < repeats; index++) {
    const begin = timing.readBigUInt64LE(index * 16), end = timing.readBigUInt64LE(index * 16 + 8);
    check(end >= begin && begin >= previous, 'backwards or overlapping GPU timestamp pairs');
    if (index === 0) first = begin;
    previous = end;
    const duration = end - begin;
    check(duration <= capNs, 'dispatch exceeds 120s');
    aggregate += duration; durations.push(duration);
    rows.push({ index, gpuMs: duration === 0n ? null : Number(duration) / 1e6, measurable: duration > 0n });
  }
  const span = previous - first;
  check(aggregate > 0n && aggregate <= capNs && span > 0n && span <= capNs, 'aggregate GPU workload must be measurable and within 120s');
  const aggregateGpuMs = Number(aggregate) / 1e6, timestampSpanGpuMs = Number(span) / 1e6;
  // No epsilon: a fenced host wall must contain both work and inter-pass gaps.
  const hostConsistency = aggregateGpuMs <= hostQueueFenceMs && timestampSpanGpuMs <= hostQueueFenceMs;
  const early = medianTwice(durations.slice(0, 16)), late = medianTwice(durations.slice(-16));
  const difference = early !== null && late !== null ? early > late ? early - late : late - early : null;
  const relativeDrift = difference === null ? null : 2 * Number(difference) / Number(early + late);
  const driftPassed = difference !== null && 40n * difference <= early + late;
  const measured = sortNs(durations.filter(v => v > 0n));
  const p05 = measured[Math.ceil(measured.length * .05) - 1], p95 = measured[Math.ceil(measured.length * .95) - 1];
  const spreadPassed = 10n * p95 <= 11n * p05;
  const unmeasurableCount = repeats - measured.length;
  return { exactRoots: true, count, repeats, rows, unmeasurableCount, aggregateGpuMs, timestampSpanGpuMs,
    hostQueueFenceMs, hostConsistency, earlyMedianMs: early === null ? null : Number(early) / 2e6,
    lateMedianMs: late === null ? null : Number(late) / 2e6, relativeDrift, driftLimit: .05,
    p05: Number(p05) / 1e6, p95: Number(p95) / 1e6, spreadLimit: 1.1,
    percentileMethod: 'Nearest rank over measurable dispatches, in milliseconds; each median requires all16 window samples measurable',
    measurementStable: unmeasurableCount === 0 && hostConsistency && driftPassed && spreadPassed,
    performanceAccepted: false, ordinaryAccepted: false,
    scope: '64 same-pipeline repeats of one retained tile under caller-owned single-queue-submission contract; not frame/FPS or speedup acceptance' };
}
