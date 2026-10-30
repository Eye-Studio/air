/** Numeric readback checks, not a continuous-domain certificate or GPU timer. */
export function inspectReliefRangeProbe(data, count, { reference, active }) {
  if (!(data instanceof Float32Array) || !Number.isInteger(count) || count < 1 || data.length !== count * 12) throw Error('Probe readback extent');
  for (let i = 0; i < count; i++) {
    const row = data.subarray(i * 12, i * 12 + 12), valid = row[8];
    if (!row.every(Number.isFinite) || row[11] !== 1234 || row[10] !== 0 || ![0, 1].includes(valid)
      || !active && valid !== 0 || reference && valid !== Number(active)
      || row[9] !== (valid ? reference ? 17 : 16 : 0)) throw Error('Invalid probe output/marker');
    for (let k = 0; k < 8; k += 2) if (row[k] > row[k + 1]) throw Error('Inverted probe range');
  }
}

export function compareReliefRangeProbe(reference, candidate, eligible = null) {
  if (!(reference instanceof Float32Array) || !(candidate instanceof Float32Array)
    || reference.length !== candidate.length || reference.length % 12 !== 0
    || eligible !== null && (!(eligible instanceof Uint8Array) || eligible.length !== reference.length / 12)) throw Error('Probe comparison extent');
  let valid = 0, unknown = 0, violations = 0; const first = [];
  for (let i = 0; i < reference.length / 12; i++) {
    if (eligible && !eligible[i]) continue;
    const at = i * 12;
    if (candidate[at + 8] === 0) { unknown++; continue; }
    valid++;
    for (let k = 0; k < 8; k += 2) if (reference[at + k] < candidate[at + k] || reference[at + k + 1] > candidate[at + k + 1]) {
      violations++;
      if (first.length < 8) first.push({ case: i, pair: k / 2, observed: [reference[at + k], reference[at + k + 1]], enclosed: [candidate[at + k], candidate[at + k + 1]] });
    }
  }
  return { valid, unknown, violations, first };
}

export function assessReliefRangeProbe(scenarios, errors) {
  const v3 = scenarios.filter(s => s.active);
  if (!v3.length || v3.some(s => s.valid === 0)) throw Error('No v3 interval coverage');
  if (v3.some(s => s.controlValidViolations === 0)) throw Error('Negative control insensitive on normally valid cases');
  return scenarios.some(s => s.violations || s.repairViolations || s.repairBitDifferences) || errors.length ? 'FAIL' : 'PASS';
}

/** Candidate usefulness diagnostic only; never supplies a traversal decision. */
export function summarizeReliefRangeBand(candidate, cases) {
  let aboveBand = 0, belowBand = 0; const widths = [];
  if (candidate.length !== cases.length * 12) throw Error('Band summary extent');
  for (let i = 0; i < cases.length; i++) {
    const at = i * 12;
    if (!candidate[at + 8]) continue;
    const toleranceUpper = Math.max(Math.fround(.05), Math.abs(cases[i][3]) * Math.fround(1e-6)) * (1 + 2 ** -20);
    aboveBand += Number(candidate[at + 6] > toleranceUpper);
    belowBand += Number(candidate[at + 7] < -toleranceUpper);
    widths.push(candidate[at + 7] - candidate[at + 6]);
  }
  widths.sort((a, b) => a - b);
  return { scope: 'Empirical enclosure vs tolerance; not a certified jump', aboveBand, belowBand,
    medianFieldWidthMetres: widths.length ? widths[Math.floor(widths.length / 2)] : null,
    maximumFieldWidthMetres: widths.length ? widths.at(-1) : null };
}
