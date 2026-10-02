const finiteArray = (a, size) => Array.isArray(a) && a.length === size && Array.from(a).every(Number.isFinite);

export function validateGlassSnapshot(result, count) {
  if (!result || typeof result.name !== 'string' || !finiteArray(result.actual, count * 8)
    || !finiteArray(result.vesselActual, 12) || !finiteArray(result.status, 4)
    || !result.status.every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff)) {
    throw new Error('Malformed glass snapshot');
  }
  if (result.status[0] !== 0) throw new Error(`Rejected glass frame: ${result.name}`);
  const norm = Math.hypot(...result.vesselActual.slice(4, 8));
  if (Math.abs(norm - 1) > 2e-6) throw new Error(`Invalid vessel quaternion: ${result.name}`);
}

/** Checks recorded publication provenance; not a claim of fluid convergence. */
export function validateGlassSequence(fixtures, results, count) {
  if (!Array.isArray(fixtures) || !fixtures.length || !Array.isArray(results)
    || fixtures.length !== results.length) throw new Error('Missing sequential GPU frames');
  let maxFrameDisplacement = 0;
  const names = new Set();
  for (let i = 0; i < fixtures.length; i++) {
    const c = fixtures[i], r = results[i];
    validateGlassSnapshot(r, count);
    if (!finiteArray(r.densityFlags, c.density?.iterations)
      || !r.densityFlags.every(n => n === 0)) throw new Error(`Density failure: ${c.name}`);
    if (names.has(c.name) || r.name !== c.name || c.observeOnly !== true || r.observeOnly !== true
      || !finiteArray(c.parameters, 28) || !finiteArray(c.vesselState, 12)
      || !finiteArray(r.vesselInput, 12)
      || (i ? c.previousName !== fixtures[i - 1].name : c.previousName !== undefined)) {
      throw new Error(`Invalid predecessor contract: ${c.name}`);
    }
    names.add(c.name);
    const input = i ? results[i - 1].vesselActual : c.vesselState;
    if (!input.every((v, k) => v === r.vesselInput[k])) throw new Error(`Unchained vessel: ${c.name}`);
    const start = [...c.parameters.slice(12, 15), 0, ...c.parameters.slice(16, 20)];
    const end = [...c.parameters.slice(20, 23), 0, ...c.parameters.slice(24, 28)];
    if (!start.every((v, k) => v === input[k]) || !end.every((v, k) => v === r.vesselActual[k])) {
      throw new Error(`Authored pose mismatch: ${c.name}`);
    }
    const time = r.vesselActual[8] + r.vesselActual[9], previous = input[8] + input[9];
    if (c.parameters[3] < 0 || !Number.isFinite(time) || time < 0
      || Math.abs(time - previous - c.parameters[3]) > 1e-10) throw new Error(`Clock mismatch: ${c.name}`);
    if (i) for (let p = 0; p < count; p++) {
      maxFrameDisplacement = Math.max(maxFrameDisplacement,
        Math.hypot(...[0, 1, 2].map(k => r.actual[p * 4 + k] - results[i - 1].actual[p * 4 + k])));
    }
  }
  if (fixtures.length > 1 && maxFrameDisplacement < 1e-8) throw new Error('Frozen particle sequence');
  return { maxFrameDisplacement };
}
