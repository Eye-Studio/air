import { analyzeReliefStepOverlap } from './relief-step-overlap.mjs';
import { assessReliefWorldFieldEvidence } from './relief-world-domain-field.mjs';
const check = (ok, text) => { if (!ok) throw Error('Domain field evidence: ' + text); };
export function assessReliefDomainFieldRows({ rows, cohort, cases, normal, changed, stats, steps }) {
  check(Array.isArray(rows) && rows.length > 0 && Array.from(rows).every(Boolean), 'Dense field rows required');
  const summarize = group => ({ terrainRows: group.filter(r => r.threshold !== null).length, supported: group.filter(r => r.field).length,
    positiveIntervals: group.filter(r => r.kind === 'leaf' && r.positiveInModel).length,
    positivePoints: group.filter(r => r.kind === 'hit-root-control' && r.positiveInModel).length,
    positiveRootIntervals: group.filter(r => r.group === 'normal' && r.kind === 'leaf' && r.expectedRoot > 0
      && r.expectedRoot >= r.interval[0] && r.expectedRoot <= r.interval[1] && r.positiveInModel).length });
  const model = { normal: summarize(rows.filter(r => r.group === 'normal')), changed: summarize(rows.filter(r => r.group === 'changed')) };
  const observations = {}, lookup = new Map();
  for (const r of rows.filter(r => ['leaf', 'hit-root-control'].includes(r.kind))) {
    const key = `${r.group}/${r.queryIndex}/${r.kind}/${r.leafIndex}`;
    check(!lookup.has(key), 'Duplicate terrain ownership'); lookup.set(key, r);
    if (r.field) check(['radial', 'height', 'field'].every(k => Array.isArray(r[k]) && r[k].length === 2
      && r[k].every(Number.isFinite) && r[k][0] <= r[k][1]) && r.positiveInModel === (r.field[0] > r.threshold), 'Ordered bounds/derived decision required');
    else check(!r.positiveInModel, 'Unresolved row cannot be positive');
  }
  for (const [group, bytes] of [['normal', normal], ['changed', changed]]) {
    const result = { samples: cases.length, supported: 0, unresolved: 0, radialEscapes: 0, heightEscapes: 0, fieldEscapes: 0, unitWeightViolations: 0 };
    cases.forEach((sample, i) => {
      const r = lookup.get(`${group}/${sample.queryIndex}/${sample.kind}/${sample.kind === 'leaf' ? sample.leafIndex : null}`);
      check(r && sample.parameter >= r.interval[0] && sample.parameter <= r.interval[1], 'Complete observation ownership required');
      if (!r.field) { result.unresolved++; return; } result.supported++;
      for (const [key, offset, bound] of [['radialEscapes', 72, r.radial], ['heightEscapes', 32, r.height], ['fieldEscapes', 12, r.field]]) {
        const v = bytes.readFloatLE(i * 80 + offset); check(Number.isFinite(v), 'Finite actual observations required');
        result[key] += Number(v < bound[0] || v > bound[1]);
      }
      result.unitWeightViolations += Number(bytes.readFloatLE(i * 80 + 36) !== 1);
    }); observations[group] = result;
  }
  const fieldReport = { canRejectRay: false, segments: { rays: cohort.results.map(ray => ({ queryIndex: ray.index, expectedRoot: ray.expectedRoot,
    bounds: rows.filter(r => r.group === 'normal' && r.kind === 'leaf' && r.queryIndex === ray.index)
      .map(r => ({ interval: r.interval, field: r.field, positiveInModel: r.positiveInModel })) })) } };
  const overlap = analyzeReliefStepOverlap(fieldReport, stats, steps);
  let stepFieldEscapes = 0;
  overlap.rows.forEach((ray, i) => ray.eventRows.forEach(event => {
    const value = steps.readFloatLE((i * 2048 + event.event) * 16 + 4);
    stepFieldEscapes += Number(fieldReport.segments.rays[i].bounds.some(b => b.field && event.t >= b.interval[0] && event.t <= b.interval[1] && (value < b.field[0] || value > b.field[1])));
  }));
  const gates = assessReliefWorldFieldEvidence({ model, observations, overlap, stepFieldEscapes });
  return { ok: gates.ok, gates, model, observations, overlap: overlap.all, stepFieldEscapes };
}
