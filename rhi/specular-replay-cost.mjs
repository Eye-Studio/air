// Fixed 16 AB/BA blocks x four measured samples per arm; warmups excluded.
export function summarizeSpecularReplayCost(reference, candidate) {
  for (const values of [reference, candidate]) {
    if (!Array.isArray(values) || values.length !== 64 || values.some(v => !Number.isFinite(v) || v <= 0)) throw Error('64 positive GPU intervals per variant required');
  }
  const summary = values => {
    const sorted = [...values].sort((a, b) => a - b);
    const quantile = q => {
      const index = (sorted.length - 1) * q, lower = Math.floor(index), upper = Math.ceil(index);
      return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
    };
    return { n: sorted.length, median: quantile(0.5), p95: quantile(0.95) };
  };
  const a = summary(reference), b = summary(candidate);
  return { reference: a, candidate: b, gain: (a.median - b.median) / a.median,
    estimator: 'Type7 interpolated quantiles; even median averages central pair',
    gate: '>=5% median lower; p95 no worse; every output must separately be exact',
    acceptedComponent: b.median <= a.median * 0.95 && b.p95 <= a.p95 };
}
