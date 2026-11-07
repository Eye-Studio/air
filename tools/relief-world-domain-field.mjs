// QA mixed model: actual GPU projection, CPU correlated radial/source bounds.
import { assertOwnedHeightSnapshot } from './captured-height-hierarchies.mjs';
import { prepareReliefCoreSourceCover, lookupReliefCoreSourceCover } from './relief-core-source-cover.mjs';
import { boundReliefRadialF32 } from './relief-radial-envelope.mjs';
import { boundReliefGeographyF32 } from './relief-geography-envelope.mjs';
import { boundReliefParentSampleF32 } from './relief-parent-sample-envelope.mjs';
import { f32Sub } from './relief-f32-ops.mjs';

const check = (ok, text) => { if (!ok) throw TypeError('World domain field: ' + text); };
const pair = a => Array.isArray(a) && a.length === 2 && Array.from(a).every(v => Number.isFinite(v) && Math.fround(v) === v) && a[0] <= a[1];
const vector = a => Array.isArray(a) && a.length === 3 && Array.from(a).every(v => Number.isFinite(v) && Math.fround(v) === v && Math.abs(v) <= 1e9);

export function composeReliefWorldDomainFields({ snapshot, pointFrame, worldFrame, prepared, projection }) {
  assertOwnedHeightSnapshot(snapshot);
  check((pointFrame instanceof Float32Array || Array.isArray(pointFrame) && Object.isFrozen(pointFrame))
    && !(pointFrame.buffer instanceof SharedArrayBuffer) && pointFrame.length === 32
    && Array.from(pointFrame).every((v, i) => Number.isFinite(v) && v === snapshot.sources.actor.frame[i]), 'projection/source frame generation mismatch');
  check(worldFrame && vector(worldFrame.cameraPosition) && vector(worldFrame.bodyCenter)
    && Number.isFinite(worldFrame.radius) && worldFrame.radius === pointFrame[3]
    && Number.isFinite(worldFrame.cameraHeight) && Math.fround(worldFrame.cameraHeight) === worldFrame.cameraHeight
    && Math.abs(worldFrame.cameraHeight) <= 1e9, 'coherent F32 world frame required');
  check(Array.isArray(prepared?.rows) && prepared.rows.length > 0 && prepared.rows.length <= 65536
    && Array.from(prepared.rows).every(Boolean) && prepared.count === prepared.rows.length
    && Array.isArray(projection?.rows) && projection.rows.length === prepared.count
    && Array.from(projection.rows).every(Boolean), 'complete independently validated world projection required');
  const cover = prepareReliefCoreSourceCover(snapshot);
  const rows = prepared.rows.map((row, i) => {
    check(row && ['normal', 'changed'].includes(row.group) && Number.isSafeInteger(row.queryIndex) && row.queryIndex >= 0
      && ['leaf', 'hit-root-control', 'invalid', 'arithmetic-control'].includes(row.kind), 'known ray-domain identity required');
    const result = { projectionIndex: i, group: row.group, queryIndex: row.queryIndex, leafIndex: row.leafIndex,
      kind: row.kind, expectedRoot: row.expectedRoot, interval: [row.minimumT, row.maximumT],
      radial: null, height: null, field: null, threshold: null, positiveInModel: false, reason: null };
    if (!['leaf', 'hit-root-control'].includes(row.kind)) return { ...result, reason: 'Not a terrain query' };
    check(vector(row.origin) && vector(row.direction) && row.direction.some(v => v !== 0)
      && pair(result.interval) && row.minimumT >= 0 && row.maximumT <= 1e9, 'bounded world ray interval required');
    check(Number.isFinite(row.expectedRoot) && (row.expectedRoot === -1 || row.expectedRoot > 0)
      && (row.kind === 'leaf' ? Number.isSafeInteger(row.leafIndex) && row.leafIndex >= 0
        : row.expectedRoot > 0 && row.minimumT === row.expectedRoot && row.maximumT === row.expectedRoot), 'complete leaf/root identity required');
    result.threshold = Math.max(.05, Math.abs(row.maximumT) * 1e-6);
    const p = projection.rows[i];
    check(p && [0, 1].includes(p.positionFlag) && [0, 1].includes(p.coordinateFlag) && p.coordinateFlag <= p.positionFlag, 'known projection flags required');
    if (!p.coordinateFlag) return { ...result, reason: 'GPU projection unresolved' };
    check(vector(p.positionLo) && vector(p.positionHi) && p.positionLo.every((v, k) => v <= p.positionHi[k])
      && Array.isArray(p.coordinate) && p.coordinate.length === 4
      && pair(p.coordinate.slice(0, 2)) && pair(p.coordinate.slice(2)), 'bounded GPU projection ranges required');
    const coordinate = { x: p.coordinate.slice(0, 2), y: p.coordinate.slice(2) };
    const support = lookupReliefCoreSourceCover(cover, coordinate, [0, 0]);
    if (!support.height) return { ...result, reason: support.reason };
    const geography = boundReliefGeographyF32(worldFrame, { minimum: p.positionLo, maximum: p.positionHi });
    const parent = geography.latitude ? boundReliefParentSampleF32(snapshot, geography) : null;
    if (!parent?.height) return { ...result, reason: 'Finite parent unresolved: ' + (parent?.reason ?? geography.reason) };
    // Preserve ray correlation. A diagonal of the GPU position box is not a ray.
    const radial = boundReliefRadialF32(worldFrame, { origin: row.origin, direction: row.direction, minimumT: row.minimumT, maximumT: row.maximumT });
    if (!radial.radial) return { ...result, reason: radial.reason };
    const field = f32Sub(radial.radial, support.height);
    return { ...result, radial: radial.radial, height: support.height, field,
      positiveInModel: field[0] > result.threshold };
  });
  const summarize = list => ({ terrainRows: list.filter(r => r.threshold !== null).length,
    supported: list.filter(r => r.field !== null).length,
    positiveIntervals: list.filter(r => r.kind === 'leaf' && r.positiveInModel).length,
    positivePoints: list.filter(r => r.kind === 'hit-root-control' && r.positiveInModel).length,
    positiveRootIntervals: list.filter(r => r.group === 'normal' && r.kind === 'leaf' && r.expectedRoot > 0
      && r.expectedRoot >= r.interval[0] && r.expectedRoot <= r.interval[1] && r.positiveInModel).length });
  return { sourceSha256: cover.logicalSha256, rows, all: summarize(rows), normal: summarize(rows.filter(r => r.group === 'normal')),
    changed: summarize(rows.filter(r => r.group === 'changed')), requiresValidatedProjection: true,
    scope: 'Mixed CPU radial/parent/source + actual GPU projection model only; not GPU complete-field execution or skipping',
    canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false };
}

export function assessReliefWorldFieldEvidence({ model, observations, overlap, stepFieldEscapes }) {
  const nonnegative = v => Number.isSafeInteger(v) && v >= 0;
  const groups = [observations?.normal, observations?.changed];
  check(groups.every(g => g && ['samples', 'supported', 'unresolved', 'radialEscapes', 'heightEscapes', 'fieldEscapes', 'unitWeightViolations'].every(k => nonnegative(g[k]))
    && g.supported + g.unresolved === g.samples), 'complete nonnegative observation counters required');
  check([model?.normal, model?.changed].every(g => g && ['terrainRows', 'supported', 'positiveIntervals', 'positivePoints', 'positiveRootIntervals'].every(k => nonnegative(g[k]))
    && g.supported <= g.terrainRows && g.positiveIntervals + g.positivePoints <= g.supported && g.positiveRootIntervals <= g.positiveIntervals), 'complete field counters required');
  const e = overlap?.all;
  check(e && ['events', 'positiveEvents', 'outsideEvents', 'unsafePositiveEvents'].every(k => nonnegative(e[k]))
    && e.positiveEvents <= e.events && e.outsideEvents <= e.events && e.unsafePositiveEvents <= e.positiveEvents
    && nonnegative(stepFieldEscapes) && stepFieldEscapes <= e.events, 'complete event counters required');
  const safetyPassed = groups.every(g => g.radialEscapes === 0 && g.heightEscapes === 0 && g.fieldEscapes === 0 && g.unitWeightViolations === 0)
    && model.normal.positiveRootIntervals === 0 && model.normal.positivePoints === 0 && stepFieldEscapes === 0
    && e.outsideEvents === 0 && e.unsafePositiveEvents === 0;
  const nonVacuous = groups.every(g => g.supported > 0) && model.normal.supported > 0 && model.changed.supported > 0
    && model.normal.positiveIntervals > 0 && e.events > 0 && e.positiveEvents > 0;
  return { safetyPassed, nonVacuous, ok: safetyPassed && nonVacuous, performanceAccepted: false };
}
