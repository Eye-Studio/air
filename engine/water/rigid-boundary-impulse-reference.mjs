/** CPU impulse oracle only; does not apply forces to Jolt or publish GPU work. */
export function rigidBoundaryImpulseReference(positions, forces, { countF, countB, bodyCount, center, dt } = {}) {
  if (![countF, countB, bodyCount].every(n => Number.isInteger(n) && n >= 0)
    || countF + countB > 65536 || bodyCount > countB) throw new RangeError('rigid impulse counts');
  const typed = a => a instanceof Float32Array || a instanceof Float64Array;
  if (!typed(positions) || positions.length % 4 || positions.length < countB * 4
    || !typed(forces) || forces.length % 4 || forces.length < (countF + countB) * 4)
    throw new RangeError('rigid impulse vec4 buffers');
  if (!center || center.length !== 3 || !Array.from(center).every(v => Number.isFinite(v) && Math.abs(v) <= 4096))
    throw new RangeError('rigid impulse center');
  if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0) throw new RangeError('rigid impulse dt');
  const linear = [0, 0, 0], angular = [0, 0, 0];
  for (let i = 0; i < bodyCount; i++) {
    const point = Array.from(positions.slice(i * 4, i * 4 + 3));
    const force = Array.from(forces.slice((countF + i) * 4, (countF + i) * 4 + 3));
    if (!point.every(v => Number.isFinite(v) && Math.abs(v) <= 4096) || !force.every(Number.isFinite))
      throw new RangeError('rigid impulse finite body input');
    const [x, y, z] = point.map((v, k) => v - center[k]);
    const [fx, fy, fz] = force;
    const torque = [y * fz - z * fy, z * fx - x * fz, x * fy - y * fx];
    for (let k = 0; k < 3; k++) { linear[k] += force[k] * dt; angular[k] += torque[k] * dt; }
  }
  if (![...linear, ...angular].every(Number.isFinite)) throw new RangeError('rigid impulse finite result');
  return { linear, angular };
}
