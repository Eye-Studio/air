// QA-only parent source support for a valid captured v3/v4 parent1 packet.
import { assertOwnedHeightSnapshot } from './captured-height-hierarchies.mjs';
import { f32Input, f32Add, f32Sub, f32Mul, f32Div } from './relief-f32-ops.mjs';
import { f32Mix, f32Smoothstep } from './relief-f32-blend.mjs';

const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
const fixed = v => f32Input(v), union = (a, b) => [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
const pair = a => Array.isArray(a) && a.length === 2 && Array.from(a).every(v => Number.isFinite(v) && Math.fround(v) === v) && a[0] <= a[1];
function wrapped(a, correctNegative) {
  const quotient = f32Div(a, fixed(360));
  const k = [Math.floor(quotient[0]), Math.floor(quotient[1])];
  if (k[0] < -4 || k[1] > 4) throw Error('Relief parent: unsupported bounded wrap quotient');
  let value = null;
  for (let i = k[0]; i <= k[1]; i++) {
    let remainder = f32Sub(a, f32Mul(fixed(360), fixed(i)));
    if (correctNegative && remainder[0] < 0) {
      const corrected = f32Add([remainder[0], Math.min(0, remainder[1])], fixed(360));
      remainder = remainder[1] < 0 ? corrected : union([0, remainder[1]], corrected);
    }
    value = value ? union(value, remainder) : remainder;
  }
  return value;
}
export function boundReliefParentSampleF32(snapshot, geography, { maxWork = 8192 } = {}) {
  assertOwnedHeightSnapshot(snapshot);
  if (!geography || !pair(geography.latitude) || !pair(geography.longitude)
      || !Number.isInteger(maxWork) || maxWork < 1 || maxWork > 1_000_000) throw TypeError('F32 geography and bounded source work required');
  const result = (values, reason = null) => freeze({ ...values, reason, operationTreeSupported: reason === null,
    arbitraryReassociationSupported: false, mappingCertificate: false, portableWgslCertificate: false,
    fieldCertificate: false, canRejectRay: false, performanceAccepted: false });
  try {
    if (!snapshot.shape.kind.endsWith('/parent-v1')) throw Error('Relief parent: unsupported parent version');
    const lat = geography.latitude, lon = geography.longitude, coarse = snapshot.sources.coarse;
    const x = f32Sub(f32Mul(f32Div(wrapped(f32Add(lon, fixed(180)), true), fixed(360)), fixed(coarse.width)), fixed(.5));
    const rawY = f32Sub(f32Mul(f32Div(f32Sub(fixed(90), lat), fixed(180)), fixed(coarse.height)), fixed(.5));
    if (x[0] < 0 && x[1] > -(2 ** -126)) throw Error('Relief parent: unsupported negative-subnormal coarse floor');
    // Polar rows have a different linear reconstruction; do not silently clamp
    // them into interior bilinear support before that operation layer exists.
    if (rawY[0] < 0 || rawY[1] > coarse.height - 1) throw Error('Relief parent: unsupported polar reconstruction domain');
    const coarseRectangle = { x0: x[0], x1: x[1], y0: rawY[0], y1: rawY[1] };
    const sampleRange = (source, rectangle) => {
      const range = source.hierarchy.range({ ...rectangle, maxWork });
      if (!range || !pair([range.minimum, range.maximum])) throw Error('Relief parent: unsupported source rectangle');
      const v = [range.minimum, range.maximum], row = f32Mix(v, v, [0, 1]);
      return { height: f32Mix(row, row, [0, 1]), range: { minimum: range.minimum, maximum: range.maximum,
        scope: range.scope, visitedNodes: range.visitedNodes, sampleReads: range.sampleReads } };
    };
    const base = sampleRange(coarse, coarseRectangle);
    const values = { height: base.height, coarse: { rectangle: coarseRectangle, ...base }, fine: null };
    const fine = snapshot.sources.fine;
    if (!fine) return result(values);
    const westIndex = (fine.west + 180) / 5, northIndex = (90 - fine.north) / 5;
    const east = wrapped(f32Sub(f32Add(lon, fixed(180)), f32Mul(fixed(westIndex), fixed(5))), false);
    const south = f32Sub(f32Sub(fixed(90), f32Mul(fixed(northIndex), fixed(5))), lat);
    const c = [east, south];
    if (c.some(a => a[1] <= 0 || a[0] >= 10)) return result({ ...values, fine: { coordinate: c, weight: [0, 0], rectangle: null } });
    if (c.some(a => a[0] < 0 && a[1] > -(2 ** -126))) throw Error('Relief parent: unsupported negative-subnormal fine branch');
    const inside = c.map(a => [Math.max(0, a[0]), Math.min(10, a[1])]);
    const outsidePossible = c.some(a => a[0] <= 0 || a[1] >= 10);
    const edge = a => { const opposite = f32Sub(fixed(10), a); return [Math.min(a[0], opposite[0]), Math.min(a[1], opposite[1])]; };
    const weights = inside.map(a => f32Smoothstep(fixed(0), fixed(.5), edge(a)));
    let weight = f32Mul(weights[0], weights[1]);
    if (outsidePossible) weight = union(weight, [0, 0]);
    const cells = inside.map(a => f32Add(f32Mul(a, fixed(60)), fixed(.5)));
    const rectangle = { x0: cells[0][0], x1: cells[0][1], y0: cells[1][0], y1: cells[1][1] };
    if (Object.values(rectangle).some(v => v < 0 || v > 601)) throw Error('Relief parent: unsupported fine posting domain');
    const detail = sampleRange(fine, rectangle);
    let height = f32Mix(base.height, detail.height, weight);
    if (weight[0] <= 0) height = union(height, base.height);
    return result({ ...values, height, fine: { coordinate: c, weight, rectangle, ...detail } });
  } catch (error) {
    if (!/^(Relief (parent|F32)|No finite outward F32 interval|F64 interval overflow)/.test(error.message)) throw error;
    return result({ height: null, coarse: null, fine: null }, error.message);
  }
}
