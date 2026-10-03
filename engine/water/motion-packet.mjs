import { normalizeVesselQuaternion } from './vessel-motion.mjs';
import { validateLiquidFloorPacket } from './floor-packet.mjs';

const axes = ['x', 'y', 'z'];
const zero = Object.freeze({ x: 0, y: 0, z: 0 });
function finiteVector(value, name) {
  if (!value || !axes.every(k => Number.isFinite(value[k]))) throw new TypeError(`${name} must be finite`);
  return axes.map(k => value[k]);
}
function finiteScalar(value, name, min, max = Infinity) {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`${name} outside supported range`);
}

/** Platform-neutral payload; subtract the f64 world origin before any f32 cast.
 * authoredAngularPath bounds the real interval, not its aliased endpoint chord.
 */
export function packLiquidMotionParameters({ vessel, dt, gravity = zero, radius,
  tolerance, authoredAngularPath, origin = zero, committedPreviousQuaternion, floorY }) {
  finiteScalar(dt, 'dt', 0, 1);
  finiteScalar(authoredAngularPath, 'authoredAngularPath', 0, Math.PI / 2);
  const anchor = finiteVector(origin, 'origin');
  const g = finiteVector(gravity, 'gravity');
  const dimensions = ['innerRadius', 'outerRadius', 'height', 'bottomThickness'].map(k => {
    finiteScalar(vessel?.[k], k, Number.MIN_VALUE);
    return vessel[k];
  });
  finiteScalar(radius, 'radius', Number.MIN_VALUE);
  finiteScalar(tolerance, 'tolerance', Number.MIN_VALUE);
  if (vessel.previousPose === vessel.pose
    || vessel.previousPose?.position === vessel.pose?.position
    || vessel.previousPose?.orientation === vessel.pose?.orientation) {
    throw new RangeError('vessel endpoints require independent historical snapshots');
  }
  const frames = [vessel?.previousPose, vessel?.pose].map((pose, index) => {
    const p = finiteVector(pose?.position, `pose${index}`)
      .map((value, k) => value - anchor[k]);
    if (p.some(value => !Number.isFinite(value) || Math.abs(value) > 4096)) {
      throw new RangeError('vessel pose must be rebased to solver-local meters');
    }
    return [...p, 0, ...normalizeVesselQuaternion(pose.orientation)];
  });
  const q0 = frames[0].slice(4), q1 = frames[1].slice(4);
  if (committedPreviousQuaternion !== undefined) {
    const raw = committedPreviousQuaternion;
    if (!(raw instanceof Float32Array) || raw.length !== 4 || !raw.every(Number.isFinite)
      || Math.abs(Math.hypot(...raw) - 1) > 1e-5) {
      throw new RangeError('committed previous quaternion must be normalized f32');
    }
    const normalized = normalizeVesselQuaternion({ x: raw[0], y: raw[1], z: raw[2], w: raw[3] });
    const same = normalized.every((v, i) => Math.abs(v - q0[i]) <= 1e-12);
    if (!same) throw new RangeError('committed quaternion does not match historical pose');
  }
  if (q0.reduce((sum, v, k) => sum + v * q1[k], 0) < 0) {
    for (let k = 0; k < 4; k++) q1[k] = -q1[k];
  }
  const chord = 4 * Math.asin(Math.min(1, Math.hypot(...q1.map((v, k) => v - q0[k])) / 2));
  if (chord > authoredAngularPath + 1e-10) throw new RangeError('angular path does not bound endpoint motion');
  if (dt === 0 && (authoredAngularPath !== 0 || q0.some((v, k) => v !== q1[k])
    || frames[0].slice(0, 3).some((v, k) => v !== frames[1][k]))) {
    throw new RangeError('paused step cannot move the vessel');
  }
  const packed = new Float32Array([...g, dt, ...dimensions,
    radius, tolerance, authoredAngularPath, 0, ...frames[0], ...frames[1]]);
  if (floorY !== undefined) {
    if (!Number.isFinite(floorY)) throw new RangeError('floorY must be finite');
    packed[11] = floorY - anchor[1];
    packed[15] = 1;
    packed[23] = 1;
  }
  // Renormalizing GPU feedback can move a component by one ULP. Keep the
  // authenticated raw start while contact math normalizes its working copy.
  if (committedPreviousQuaternion !== undefined) {
    packed.set(committedPreviousQuaternion, 16);
    if (dt === 0) packed.set(committedPreviousQuaternion, 24);
  }
  if (!packed.every(Number.isFinite)) throw new RangeError('motion payload overflows float32');
  for (const k of [4, 5, 6, 7, 8, 9]) {
    if (!(packed[k] > 0)) throw new RangeError('positive motion value underflows float32');
  }
  if (!(packed[5] > packed[4]) || !(packed[6] > packed[7])) {
    throw new RangeError('glass dimensions collapse in float32');
  }
  if (dt > 0 && packed[3] === 0) throw new RangeError('dt underflows float32');
  if (authoredAngularPath > 0 && packed[10] === 0) throw new RangeError('angular path underflows float32');
  validateLiquidFloorPacket(packed);
  // Round the bound outward: round-to-nearest must not shorten authored motion.
  if (packed[10] < authoredAngularPath) {
    const bits = new Uint32Array(packed.buffer);
    bits[10] += 1;
  }
  return packed;
}
