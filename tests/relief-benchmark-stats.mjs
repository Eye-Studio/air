export function summarizeGpuSamples(samples) {
  if (!Array.isArray(samples) || samples.length < 9 || samples.length > 64
      || samples.some(n => !Number.isFinite(n) || n <= 0))
    throw RangeError('Need 9..64 finite positive GPU nanosecond samples');
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const deviations = samples.map(n => Math.abs(n - median)).sort((a, b) => a - b);
  return { medianNs: median, p95Ns: sorted[Math.ceil(sorted.length * .95) - 1],
    minNs: sorted[0], maxNs: sorted.at(-1), madNs: deviations[Math.floor(deviations.length / 2)],
    samplesNs: [...samples] };
}

export function benchmarkOrder(round, count = 3) {
  if (!Number.isInteger(round) || round < 0 || !Number.isInteger(count) || count < 1 || count > 8)
    throw RangeError('Invalid bounded benchmark order');
  return Array.from({ length: count }, (_, i) => (round + i) % count);
}
