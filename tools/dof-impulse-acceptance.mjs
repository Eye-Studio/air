// Project quality budgets, separate from successful execution/finite GPU output.
export function assessDofImpulseResults({ results, center }) {
  if (!Array.isArray(results) || !Array.isArray(center) || center.length !== 2 || !center.every(Number.isFinite)) {
    throw TypeError('Impulse acceptance requires results and center');
  }
  const checks = [];
  for (const result of results) {
    const { metrics, inputMass, mode, name } = result;
    if (!(inputMass > 0) || !Number.isFinite(inputMass) || !metrics ||
        !Number.isFinite(metrics.mass) || metrics.mass < 0 || !Number.isFinite(metrics.rmsRadius) || metrics.rmsRadius < 0 ||
        !Array.isArray(metrics.centroid) || metrics.centroid.length !== 2 || !metrics.centroid.every(Number.isFinite)) {
      throw RangeError('Incomplete finite impulse metrics');
    }
    const relativeEnergyError = Math.abs(metrics.mass / inputMass - 1);
    checks.push({ name, mode, gate: 'energy', actual: relativeEnergyError, maximum: .05, passed: relativeEnergyError <= .05 });
    const centroidError = Math.hypot(metrics.centroid[0] - center[0], metrics.centroid[1] - center[1]);
    checks.push({ name, mode, gate: 'centroid-half-pixels', actual: centroidError, maximum: 1, passed: centroidError <= 1 });
    if (name === 'near-mixed') {
      const reference = results.find(r => r.name === 'near-2' && r.mode === mode);
      if (!reference || !(reference.metrics.rmsRadius > 0)) {
        checks.push({ name, mode, gate: 'small-source-width', actual: metrics.rmsRadius, maximum: null, passed: false, reason: 'Missing isolated small-radius reference' });
        continue;
      }
      const maximum = reference.metrics.rmsRadius * 1.25 + .25;
      checks.push({ name, mode, gate: 'small-source-width', actual: metrics.rmsRadius, maximum, passed: metrics.rmsRadius <= maximum });
    }
  }
  // Missing modes/cases must not turn an incomplete run into a successful gate.
  const expected = ['near-2', 'near-8', 'near-24', 'far-2', 'far-8', 'far-24', 'near-mixed'];
  const complete = results.length === 21 && results.every(r => r.frames === (r.mode === 2 ? 16 : 1)) &&
    expected.every(name => [1, 2, 3].every(mode => results.filter(r => r.name === name && r.mode === mode).length === 1));
  return { passed: complete && checks.every(c => c.passed), complete, units: 'Half-resolution pixels; raw linear selected-channel energy', checks };
}
