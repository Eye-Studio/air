/** Combine one contact and one capillary snapshot. Chronology stays a single apply. */

const MOMENT_REFERENCE = 'solver-origin-v1';
const IDENTITY = Object.freeze([
  'frameId', 'ownerGeneration', 'bodyGeneration', 'solverFrameGeneration',
]);

function requirePositiveU32(value, name) {
  if (!Number.isInteger(value) || value < 1 || value > 0xffffffff)
    throw new RangeError(`glass reaction merge ${name}`);
}

function requireFiniteVec3(vec, name) {
  if (!vec || vec.length !== 3)
    throw new RangeError(`glass reaction merge ${name}`);
  for (let i = 0; i < 3; i++) {
    if (typeof vec[i] !== 'number' || !Number.isFinite(vec[i]))
      throw new RangeError(`glass reaction merge ${name} not finite`);
  }
}

function addFiniteVec3(a, b, name) {
  requireFiniteVec3(a, name);
  requireFiniteVec3(b, name);
  const sum = [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  if (sum.some(v => !Number.isFinite(v) || !Number.isFinite(Math.fround(v))))
    throw new RangeError(`glass reaction merge ${name} overflow`);
  // Each source is GPU f32; the Jolt feedback ABI also requires f32 values.
  return sum.map(Math.fround);
}

export function mergeGlassReactions(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object')
    throw new TypeError('glass reaction merge requires two snapshots');
  if (a.accepted !== true || b.accepted !== true)
    throw new RangeError('glass reaction merge requires accepted snapshots');
  if (a.momentReference !== MOMENT_REFERENCE || b.momentReference !== MOMENT_REFERENCE)
    throw new RangeError('glass reaction merge momentReference');
  for (const key of IDENTITY) {
    requirePositiveU32(a[key], key);
    if (a[key] !== b[key]) throw new RangeError(`glass reaction merge ${key} mismatch`);
  }
  if('hostGeneration' in a&&'hostGeneration' in b){
    const left=a.hostGeneration,right=b.hostGeneration;
    if(!left||!right||typeof left!=='object'||typeof right!=='object'
      ||['ownerGeneration','bodyGeneration','solverFrameGeneration'].some(key=>left[key]!==right[key]))
      throw new RangeError('glass reaction merge hostGeneration mismatch');
  }
  const linear = Object.freeze(addFiniteVec3(a.linear, b.linear, 'linear'));
  const angular = Object.freeze(addFiniteVec3(a.angular, b.angular, 'angular'));
  const merged = {
    accepted: true,
    frameId: a.frameId,
    ownerGeneration: a.ownerGeneration,
    bodyGeneration: a.bodyGeneration,
    solverFrameGeneration: a.solverFrameGeneration,
    momentReference: MOMENT_REFERENCE,
    linear,
    angular,
  };
  if ('hostGeneration' in a) merged.hostGeneration = a.hostGeneration;
  else if ('hostGeneration' in b) merged.hostGeneration = b.hostGeneration;
  return Object.freeze(merged);
}
