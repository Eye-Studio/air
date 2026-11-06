const check = (ok, text) => { if (!ok) throw Error('Relief step overlap: ' + text); };
export function analyzeReliefStepOverlap(fieldReport, stats, steps) {
  const rays = fieldReport?.segments?.rays;
  check(Array.isArray(rays) && rays.length === 12 && fieldReport.canRejectRay === false, 'fixed twelve-ray model required');
  check(Buffer.isBuffer(stats) && stats.length === 16 * 16 && Buffer.isBuffer(steps)
    && !(stats.buffer instanceof SharedArrayBuffer) && !(steps.buffer instanceof SharedArrayBuffer)
    && steps.length === (12 * 2048 + 4) * 16, 'exact bounded observer extents required');
  for (const ray of rays) {
    check(Number.isSafeInteger(ray.queryIndex) && ray.queryIndex >= 0 && Number.isFinite(ray.expectedRoot)
      && Array.isArray(ray.bounds) && ray.bounds.length > 0 && ray.bounds.length <= 1024, 'bounded ray metadata required');
    for (const leaf of ray.bounds) {
      check(Array.isArray(leaf.interval) && leaf.interval.length === 2 && leaf.interval.every(Number.isFinite)
        && leaf.interval[0] >= 0 && leaf.interval[0] <= leaf.interval[1]
        && (leaf.field === null || Array.isArray(leaf.field) && leaf.field.length === 2 && leaf.field.every(Number.isFinite)
          && leaf.field[0] <= leaf.field[1]) && typeof leaf.positiveInModel === 'boolean', 'closed field leaf required');
      check(leaf.positiveInModel === (leaf.field !== null && leaf.field[0] > Math.max(.05, Math.abs(leaf.interval[1]) * 1e-6)), 'model positivity must be derived');
    }
  }
  const poison = bytes => { for (let at = 0; at < bytes.length; at += 4) check(bytes.readUInt32LE(at) === 0x7fc0a111, 'poison changed'); };
  poison(stats.subarray(12 * 16)); poison(steps.subarray(12 * 2048 * 16));
  const rows = rays.map((ray, index) => {
    const [calls, loops, count, overflow] = [0, 1, 2, 3].map(k => stats.readUInt32LE(index * 16 + k * 4));
    check(calls === 1 && loops <= 1024 && count >= 1 && count <= loops + 1 && overflow === 0, 'bounded complete canonical trace required');
    let positiveEvents = 0, outsideEvents = 0, unsafePositiveEvents = 0;
    const events = Array.from({ length: count }, (_, event) => {
      const at = (index * 2048 + event) * 16;
      const [t, field, kind, pad] = [0, 1, 2, 3].map(k => steps.readFloatLE(at + k * 4));
      check([t, field, kind, pad].every(Number.isFinite) && t >= 0 && pad === 0 && kind === (event === 0 ? 0 : 1), 'finite ordered event kind required');
      const leaves = ray.bounds.filter(b => t >= b.interval[0] && t <= b.interval[1]);
      const positive = leaves.some(b => b.positiveInModel);
      positiveEvents += Number(positive); outsideEvents += Number(leaves.length === 0);
      const unsafe = positive && field <= Math.max(.05, Math.abs(t) * 1e-6);
      unsafePositiveEvents += Number(unsafe);
      return { event, t, field, positiveInModel: positive, unsafePositive: unsafe, outsideModel: leaves.length === 0 };
    });
    poison(steps.subarray((index * 2048 + count) * 16, (index + 1) * 2048 * 16));
    return { queryIndex: ray.queryIndex, expectedRoot: ray.expectedRoot, calls, loops, events: count,
      positiveEvents, outsideEvents, unsafePositiveEvents, eventRows: events };
  });
  const summarize = list => ({ rays: list.length, loops: list.reduce((s, r) => s + r.loops, 0),
    events: list.reduce((s, r) => s + r.events, 0), positiveEvents: list.reduce((s, r) => s + r.positiveEvents, 0),
    outsideEvents: list.reduce((s, r) => s + r.outsideEvents, 0), unsafePositiveEvents: list.reduce((s, r) => s + r.unsafePositiveEvents, 0) });
  return { all: summarize(rows), misses: summarize(rows.filter(r => r.expectedRoot < 0)), hits: summarize(rows.filter(r => r.expectedRoot > 0)), rows,
    interpretation: 'Observed trace-sample event overlap only, NOT skipped GPU work, timing or a portable clearance certificate',
    canRejectRay: false, performanceAccepted: false, fieldCertificate: false };
}
