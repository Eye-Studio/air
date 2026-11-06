// QA source-coordinate model only. No world mapping or renderer activation.
import { boundReliefPointSampleF32 } from './relief-point-sample-envelope.mjs';
import { f32Input, f32Sub, f32Div } from './relief-f32-ops.mjs';

const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

export function boundReliefCoreSourceF32(source, coordinate) {
  // Array.from also rejects holes that Array.every alone would silently skip.
  if (!coordinate || !['x', 'y'].every(key => Array.isArray(coordinate[key]) && coordinate[key].length === 2
    && Array.from(coordinate[key]).every(v => Number.isFinite(v) && Math.fround(v) === v)
    && coordinate[key][0] <= coordinate[key][1])) throw TypeError('Dense ordered F32 coordinate intervals required');
  const sample = boundReliefPointSampleF32(source, coordinate);
  const ratios = [];
  const result = (height, reason = null) => freeze({ height, weight: height ? [1, 1] : null,
    coordinate: { x: [...coordinate.x], y: [...coordinate.y] }, ratios,
    reason, qaOnly: true, operationTreeSupported: height !== null, unitActorWeight: height !== null,
    finiteParentRequired: true,
    parentDependencyRemovedInModel: height !== null,
    assumptions: ['finite parent for inherited mix(parent,height,1)',
      'literal smoothstep clamp and polynomial; no arbitrary algebraic reassociation',
      'source-coordinate input only; no world-to-source mapping proof'],
    arbitraryReassociationSupported: false, mappingCertificate: false, fieldCertificate: false,
    portableWgslCertificate: false, canRejectRay: false, performanceAccepted: false });
  if (!sample.height) return result(null, sample.reason ?? 'Point height unresolved');
  if (sample.outsidePossible) return result(null, 'Entire coordinate rectangle must be inside actor support');
  try {
    const blend = f32Input(source.frame[15]);
    for (const [axis, size] of [['x', source.width], ['y', source.height]]) {
      const range = coordinate[axis];
      const opposite = f32Sub([size - 1, size - 1], range);
      const edge = [Math.min(range[0], opposite[0]), Math.min(range[1], opposite[1])];
      // Include both subtractions in inherited smoothstep, even though their
      // scalar zero operands make them exact for these normal source values.
      const ratio = f32Div(f32Sub(edge, [0, 0]), f32Sub(blend, [0, 0]));
      ratios.push(ratio);
    }
    if (ratios.some(ratio => ratio[0] < 1)) return result(null, 'Rounded edge/blend ratio does not certify saturation on both axes');
    // clamp(ratio,0,1)=1 exactly. Then 1*1*(3-2*1)=1, and
    // the two axis weights multiply to exactly 1. Finite parent*0 vanishes.
    return result([...sample.height]);
  } catch (error) {
    if (!/^(Relief F32 ops: unsupported|No finite outward F32 interval|F64 interval overflow)/.test(error.message)) throw error;
    return result(null, error.message);
  }
}
