const check = (ok, message) => { if (!ok) throw Error(`Segment observer: ${message}`); };
const finitePair = a => Array.isArray(a) && a.length === 2 && a.every(Number.isFinite) && a[0] <= a[1];
const vector = a => Array.isArray(a) && a.length === 3 && a.every(v => Number.isFinite(v) && Math.fround(v) === v);
function adjacentPositive(value, step) {
  const bytes = Buffer.alloc(4); bytes.writeFloatLE(value);
  bytes.writeUInt32LE(bytes.readUInt32LE() + step); return bytes.readFloatLE();
}

/** Selected samples only, not a portable all-points clearance certificate. */
export function createSegmentObserverCases(cohort) {
  check(cohort?.results?.length === 12 && cohort.canRejectRay === false, 'fixed twelve-ray numerical cohort required');
  const cases = [];
  for (const row of cohort.results) {
    check(Number.isInteger(row.index) && vector(row.ray?.origin) && vector(row.ray?.direction)
      && Array.isArray(row.cover?.leaves) && row.cover.leaves.length <= 1023, 'bounded captured ray/cover required');
    for (const [leafIndex, leaf] of row.cover.leaves.entries()) {
      if (leaf.reason === 'budget') { check(leaf.field === null && !leaf.numericallyClear, 'budget leaf contract'); continue; }
      check(finitePair(leaf.interval) && leaf.interval[0] >= 0 && finitePair(leaf.field), 'finite leaf bounds required');
      const [a, b] = leaf.interval;
      for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
        let parameter = Math.fround(a + (b - a) * fraction);
        if (parameter < a) parameter = adjacentPositive(parameter, 1);
        if (parameter > b) parameter = adjacentPositive(parameter, -1);
        check(Number.isFinite(parameter) && parameter >= a && parameter <= b, 'leaf has no selected representable F32 parameter');
        cases.push({ queryIndex: row.index, leafIndex, fraction, kind: 'leaf', parameter,
          interval: [...leaf.interval], fieldBound: [...leaf.field], numericallyClear: leaf.numericallyClear,
          origin: [...row.ray.origin], direction: [...row.ray.direction] });
      }
    }
    if (row.expectedRoot > 0) cases.push({ queryIndex: row.index, kind: 'hit-root-control', parameter: row.expectedRoot,
      origin: [...row.ray.origin], direction: [...row.ray.direction] });
  }
  check(cases.length > 0 && cases.length <= 65536, 'bounded sample count required');
  const bytes = Buffer.alloc(cases.length * 32);
  cases.forEach((sample, index) => {
    check(Math.fround(sample.parameter) === sample.parameter, 'F32 sample parameter required');
    sample.origin.forEach((v, lane) => bytes.writeFloatLE(v, index * 32 + lane * 4));
    bytes.writeFloatLE(sample.parameter, index * 32 + 12);
    sample.direction.forEach((v, lane) => bytes.writeFloatLE(v, index * 32 + 16 + lane * 4));
  });
  return { cases, bytes };
}

export function analyzeSegmentObserverReadback(cases, output, model) {
  check(Array.isArray(cases) && cases.length > 0 && cases.length <= 65536 && Buffer.isBuffer(output)
    && output.length === (cases.length + 4) * 16, 'exact bounded sample output plus four tail records required');
  for (let at = cases.length * 16; at < output.length; at += 4) check(output.readUInt32LE(at) === 0x7fc0a111, 'observer tail poison changed');
  let violations = 0, clearUnsafe = 0, clearSamples = 0, maximumLowViolation = 0, maximumHighViolation = 0;
  let maximumPositionError = 0, maximumModelFieldError = 0, minimumClearMargin = Infinity;
  const worst = [];
  cases.forEach((sample, index) => {
    check(vector(sample?.origin) && vector(sample?.direction) && Number.isFinite(sample.parameter)
      && Math.fround(sample.parameter) === sample.parameter && sample.parameter >= 0, 'finite F32 sample required');
    if (sample.kind === 'leaf') check(finitePair(sample.interval) && finitePair(sample.fieldBound)
      && sample.parameter >= sample.interval[0] && sample.parameter <= sample.interval[1]
      && typeof sample.numericallyClear === 'boolean', 'bounded leaf sample required');
    else check(sample.kind === 'hit-root-control', 'known sample kind required');
    const values = [0, 4, 8, 12].map(k => output.readFloatLE(index * 16 + k));
    check(values.every(Number.isFinite), 'nonfinite observer output');
    const position = values.slice(0, 3), field = values[3];
    const expectedPosition = sample.origin.map((v, lane) => v + sample.direction[lane] * sample.parameter);
    maximumPositionError = Math.max(maximumPositionError, ...position.map((v, lane) => Math.abs(v - expectedPosition[lane])));
    const modelField = model?.sample(position).field;
    if (model) { check(Number.isFinite(modelField), 'finite numerical-model sample required'); maximumModelFieldError = Math.max(maximumModelFieldError, Math.abs(field - modelField)); }
    if (sample.kind !== 'leaf') return;
    const low = Math.max(0, sample.fieldBound[0] - field), high = Math.max(0, field - sample.fieldBound[1]);
    maximumLowViolation = Math.max(maximumLowViolation, low); maximumHighViolation = Math.max(maximumHighViolation, high);
    if (low > 0 || high > 0) {
      violations++;
      worst.push({ index, queryIndex: sample.queryIndex, leafIndex: sample.leafIndex, parameter: sample.parameter,
        field, fieldBound: sample.fieldBound, low, high, position });
    }
    if (sample.numericallyClear) {
      clearSamples++;
      const margin = field - Math.max(0.05, Math.abs(sample.parameter) * 1e-6);
      minimumClearMargin = Math.min(minimumClearMargin, margin); if (!(margin > 0)) clearUnsafe++;
    }
  });
  worst.sort((a, b) => Math.max(b.low, b.high) - Math.max(a.low, a.high));
  return { samples: cases.length, violations, clearSamples, clearUnsafe, minimumClearMargin: clearSamples ? minimumClearMargin : null,
    maximumLowViolation, maximumHighViolation, maximumPositionError,
    maximumModelFieldError: model ? maximumModelFieldError : null, worst: worst.slice(0, 16),
    sampledBoundsContained: violations === 0, sampledClearancePreserved: clearUnsafe === 0,
    interpretation: 'Selected F32 GPU samples only; not an all-points error bound, rejection certificate or cost gate',
    canRejectRay: false, portableWgslCertificate: false, performanceAccepted: false, fullSceneAccepted: false };
}
