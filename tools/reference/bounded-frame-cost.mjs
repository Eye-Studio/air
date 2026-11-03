const MODES = Object.freeze(['original', 'accelerated', 'original']);
const REPORT_SCOPE = 'bounded submitted GPU frames, not foreground FPS';
const POLICY = Object.freeze({ minGain: 0.05, maxControlDrift: 0.02 });
const SKIP_COUNTS = Object.freeze([
  'fgSkipCount', 'backgroundSkipCount', 'uploadBusyCount', 'throttledCount',
]);

/** Evaluate retained whole-encoder timestamps only; never infer FPS or pass sums. */
export function evaluateBoundedFrameCost(runs) {
  if (!Array.isArray(runs) || runs.length !== 3) {
    throw new TypeError('Exactly three ordered original/accelerated/original records required');
  }

  const gpuMedianMs = [], gpuP95Ms = [];
  let conditionKey;
  for (let i = 0; i < MODES.length; i++) {
    const run = runs[i];
    if (!run || run.mode !== MODES[i]) {
      throw new TypeError(`Run ${i}: expected mode ${MODES[i]}`);
    }
    if (typeof run.conditionKey !== 'string' || !run.conditionKey.trim()
        || run.conditionKey.length > 4096) {
      throw new TypeError(`Run ${i}: nonempty conditionKey of at most 4096 characters required`);
    }
    if (i === 0) conditionKey = run.conditionKey;
    if (run.conditionKey !== conditionKey) {
      throw new TypeError(`Run ${i}: mismatched conditionKey`);
    }

    const report = run.report, snapshot = report?.snapshot;
    if (report?.scope !== REPORT_SCOPE || report.frames !== 240) {
      throw new TypeError(`Run ${i}: bounded submitted GPU scope and exactly 240 frames required`);
    }
    if (snapshot?.gpuCapability?.available !== true) {
      throw new TypeError(`Run ${i}: available GPU timestamps required`);
    }
    if (!Number.isSafeInteger(snapshot.sceneFrameCount) || snapshot.sceneFrameCount < 240
        || SKIP_COUNTS.some(key => snapshot[key] !== 0)) {
      throw new TypeError(`Run ${i}: at least 240 scene frames and zero FG/background/upload/cap skips required`);
    }
    const metric = snapshot.gpuFrame;
    if (metric?.count !== 120 || !Number.isFinite(metric.median) || metric.median <= 0
        || !Number.isFinite(metric.p95) || metric.p95 <= 0 || metric.p95 < metric.median) {
      throw new TypeError(`Run ${i}: exactly 120 finite positive whole-GPU samples with p95 >= median required`);
    }
    gpuMedianMs.push(metric.median);
    gpuP95Ms.push(metric.p95);
  }

  const [first, accelerated, last] = gpuMedianMs;
  const controlDrift = Math.abs(last - first) / Math.min(first, last);
  const gains = [first, last].map(control => (control - accelerated) / control);
  const status = controlDrift > POLICY.maxControlDrift ? 'INVALID_CONTROL_DRIFT'
    : gains.every(gain => gain >= POLICY.minGain) ? 'PASS_BOUNDED_COST' : 'REJECT_GAIN';
  return {
    status, conditionKey, gpuMedianMs, gpuP95Ms, controlDrift, gains, policy: POLICY,
    scope: 'Bounded submitted GPU cost only; not foreground FPS, game FPS, or default acceptance.',
  };
}
