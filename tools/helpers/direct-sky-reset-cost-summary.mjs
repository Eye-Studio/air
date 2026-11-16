const MODES = Object.freeze([0, .5, 1.5, 2, 2.5, 3, -1]);
const median = values => { const a = [...values].sort((x, y) => x - y); return (a[1] + a[2]) / 2; };

/** Same original Direct budget: median <= baseline*1.10 + .15ms for EVERY mode.
 * Controlled complete Direct only, never whole-game or startup acceptance. */
export function summarizeSkyResetCost(records) {
  if (!Array.isArray(records) || records.length !== 56) throw TypeError('Seven paired four-sample modes required');
  const seen = new Set();
  for (const row of records) {
    const key = [row?.mode, row?.name, row?.sample].join(':');
    if (!row || !MODES.includes(row.mode) || !['baseline', 'candidate'].includes(row.name)
        || !Number.isInteger(row.sample) || row.sample < 0 || row.sample > 3 || seen.has(key)
        || row.exact !== true || !Number.isFinite(row.gpuMs) || row.gpuMs <= 0
        || !Number.isInteger(row.positive) || row.positive <= 100) throw TypeError('Invalid measured Direct sample');
    seen.add(key);
  }
  const modes = MODES.map(mode => {
    const value = name => median(records.filter(row => row.mode === mode && row.name === name).map(row => row.gpuMs));
    const baseline = value('baseline'), candidate = value('candidate'), budget = baseline * 1.10 + .15;
    return { mode, baseline, candidate, budget, passed: candidate <= budget };
  });
  return { modes, costAccepted: modes.every(row => row.passed), ordinaryAccepted: false,
    scope: 'Complete controlled Direct graph; excludes game/actor/post/presentation/startup.' };
}
