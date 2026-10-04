/** Synchronous real-Jolt consumer for root-gated capillary rigid feedback snapshots. */

const MOMENT_REFERENCE = 'solver-origin-v1';
const ORTHONORMAL_EPS = 1e-6;
const RH_DET_EPS = 1e-5;
const F32_MAX = 3.4028234663852886e+38;

function requirePositiveU32(value, name) {
  if (!Number.isInteger(value) || value < 1 || value > 0xffffffff)
    throw new RangeError(`liquid rigid feedback consumer ${name}`);
}

function requireFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new RangeError(`liquid rigid feedback consumer ${name}`);
}

function requireFiniteVec3(vec, name) {
  if (!Array.isArray(vec) || vec.length !== 3)
    throw new RangeError(`liquid rigid feedback consumer ${name}`);
  for (let i = 0; i < 3; i++) requireFiniteNumber(vec[i], name);
}

function requireF32RepresentableVec3(vec, name) {
  requireFiniteVec3(vec, name);
  for (let i = 0; i < 3; i++) {
    const v = vec[i];
    if (Math.abs(v) > F32_MAX || Math.fround(v) !== v)
      throw new RangeError(`liquid rigid feedback consumer ${name} f32`);
  }
}

function requireFiniteF32Output(vec, name) {
  requireFiniteVec3(vec, name);
  if (vec.some(v => !Number.isFinite(Math.fround(v))))
    throw new RangeError(`liquid rigid feedback consumer ${name} f32 overflow`);
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function length(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

function validateFrame(frame) {
  if (!frame || typeof frame !== 'object')
    throw new TypeError('liquid rigid feedback consumer frame');
  requireFiniteVec3(frame.origin, 'origin');
  if (!Array.isArray(frame.axes) || frame.axes.length !== 3)
    throw new RangeError('liquid rigid feedback consumer axes');
  const axes = frame.axes.map((axis, i) => {
    requireFiniteVec3(axis, `axes[${i}]`);
    return [axis[0], axis[1], axis[2]];
  });
  for (let i = 0; i < 3; i++) {
    if (Math.abs(length(axes[i]) - 1) > ORTHONORMAL_EPS)
      throw new RangeError('liquid rigid feedback consumer axes orthonormal');
    for (let j = i + 1; j < 3; j++) {
      if (Math.abs(dot(axes[i], axes[j])) > ORTHONORMAL_EPS)
        throw new RangeError('liquid rigid feedback consumer axes orthonormal');
    }
  }
  const det = dot(axes[0], cross(axes[1], axes[2]));
  if (!(det > 0) || Math.abs(det - 1) > RH_DET_EPS)
    throw new RangeError('liquid rigid feedback consumer axes right-handed');
  return Object.freeze({
    origin: Object.freeze([frame.origin[0], frame.origin[1], frame.origin[2]]),
    axes: Object.freeze(axes.map(a => Object.freeze(a.slice()))),
  });
}

function rotateSolverToJolt(axes, v) {
  // Columns map solver-local -> Jolt local: R * v = x*vx + y*vy + z*vz
  return [
    axes[0][0] * v[0] + axes[1][0] * v[1] + axes[2][0] * v[2],
    axes[0][1] * v[0] + axes[1][1] * v[1] + axes[2][1] * v[2],
    axes[0][2] * v[0] + axes[1][2] * v[1] + axes[2][2] * v[2],
  ];
}

function projectJoltToSolver(axes, v) {
  // C_local = R^T * v  (row i is column i of R)
  return [dot(axes[0], v), dot(axes[1], v), dot(axes[2], v)];
}

function readVec3(joltVec) {
  return [joltVec.GetX(), joltVec.GetY(), joltVec.GetZ()];
}

function destroyQuiet(Jolt, obj) {
  if (!obj) return;
  try { Jolt.destroy(obj); } catch { /* temporary vector cleanup */ }
}

/**
 * @param {{
 *   Jolt: object,
 *   ownerGeneration: number,
 *   bodyGeneration: number,
 *   solverFrameGeneration: number,
 *   frame: {origin:number[], axes:number[][]},
 *   getBodyContext: Function,
 *   firstFrameId?: number,
 * }} options
 */
export function createLiquidRigidFeedbackConsumer(options = {}) {
  const {
    Jolt,
    ownerGeneration,
    bodyGeneration,
    solverFrameGeneration,
    frame,
    getBodyContext,
    firstFrameId = 1,
  } = options;
  if (!Jolt || typeof Jolt.Vec3 !== 'function' || typeof Jolt.destroy !== 'function')
    throw new TypeError('liquid rigid feedback consumer Jolt');
  if (typeof getBodyContext !== 'function')
    throw new TypeError('liquid rigid feedback consumer getBodyContext');
  requirePositiveU32(ownerGeneration, 'ownerGeneration');
  requirePositiveU32(bodyGeneration, 'bodyGeneration');
  requirePositiveU32(solverFrameGeneration, 'solverFrameGeneration');
  requirePositiveU32(firstFrameId, 'firstFrameId');
  const fixedFrame = validateFrame(frame);

  let disposed = false;
  let applying = false;
  let poisoned = null;
  let lastFrameId = 0;
  let expectFrameId = firstFrameId >>> 0;

  const markConsumed = (frameId) => {
    lastFrameId = frameId >>> 0;
    expectFrameId = lastFrameId + 1;
  };

  const apply = (decodedSnapshot) => {
    if (disposed) throw new Error('liquid rigid feedback consumer disposed');
    if (poisoned) throw poisoned;
    if (applying) throw new Error('liquid rigid feedback consumer reentry');
    applying = true;
    try {
      if (!decodedSnapshot || typeof decodedSnapshot !== 'object')
        throw new TypeError('liquid rigid feedback consumer snapshot');
      const frameId = decodedSnapshot.frameId;
      requirePositiveU32(frameId, 'frameId');
      if (lastFrameId !== 0 && frameId === lastFrameId)
        return false;
      if (frameId !== expectFrameId)
        throw new RangeError('liquid rigid feedback consumer frame chronology');

      if (decodedSnapshot.ownerGeneration !== ownerGeneration
        || decodedSnapshot.bodyGeneration !== bodyGeneration
        || decodedSnapshot.solverFrameGeneration !== solverFrameGeneration)
        throw new RangeError('liquid rigid feedback consumer generation mismatch');
      if (decodedSnapshot.momentReference !== MOMENT_REFERENCE)
        throw new RangeError('liquid rigid feedback consumer momentReference');

      const accepted = decodedSnapshot.accepted === true;
      if (decodedSnapshot.accepted !== true && decodedSnapshot.accepted !== false)
        throw new RangeError('liquid rigid feedback consumer accepted');

      requireF32RepresentableVec3(decodedSnapshot.linear, 'linear');
      requireF32RepresentableVec3(decodedSnapshot.angular, 'angular');
      const linear = [
        decodedSnapshot.linear[0],
        decodedSnapshot.linear[1],
        decodedSnapshot.linear[2],
      ];
      const angular = [
        decodedSnapshot.angular[0],
        decodedSnapshot.angular[1],
        decodedSnapshot.angular[2],
      ];

      if (!accepted) {
        if (linear.some(v => v !== 0) || angular.some(v => v !== 0))
          throw new RangeError('liquid rigid feedback consumer rejected nonzero');
        markConsumed(frameId);
        return false;
      }

      const ctx = getBodyContext();
      if (disposed) throw new Error('liquid rigid feedback consumer disposed during context lookup');
      if (ctx == null)
        throw new Error('liquid rigid feedback consumer body context');
      if (ctx.ownerGeneration !== ownerGeneration
        || ctx.bodyGeneration !== bodyGeneration
        || ctx.solverFrameGeneration !== solverFrameGeneration)
        throw new Error('liquid rigid feedback consumer replaced context');
      if (ctx.isStepping !== false)
        throw new Error('liquid rigid feedback consumer stepping');
      const { body, bodyInterface } = ctx;
      if (!body || !bodyInterface || typeof body.GetID !== 'function'
        || typeof body.GetCenterOfMassPosition !== 'function'
        || typeof body.IsDynamic !== 'function'
        || typeof bodyInterface.AddImpulse !== 'function'
        || typeof bodyInterface.AddAngularImpulse !== 'function')
        throw new TypeError('liquid rigid feedback consumer live body');
      if (!body.IsDynamic()) throw new TypeError('liquid rigid feedback consumer requires dynamic body');
      if ([...linear, ...angular].every(v => v === 0)) {
        markConsumed(frameId);
        return false;
      }

      const com = body.GetCenterOfMassPosition();
      const comWorld = readVec3(com);
      const deltaWorld = sub(comWorld, fixedFrame.origin);
      const cLocal = projectJoltToSolver(fixedFrame.axes, deltaWorld);
      requireFiniteVec3(cLocal, 'center of mass');
      if (cLocal.some(v => Math.abs(v) > 4096)) throw new RangeError('liquid rigid feedback consumer local center of mass');
      const kCom = sub(angular, cross(cLocal, linear));
      const jJolt = rotateSolverToJolt(fixedFrame.axes, linear);
      const kJolt = rotateSolverToJolt(fixedFrame.axes, kCom);
      requireFiniteF32Output(jJolt, 'transformed linear');
      requireFiniteF32Output(kJolt, 'transformed angular');

      let impulseVec = null;
      let angularVec = null;
      let mutated = false;
      try {
        impulseVec = new Jolt.Vec3(jJolt[0], jJolt[1], jJolt[2]);
        angularVec = new Jolt.Vec3(kJolt[0], kJolt[1], kJolt[2]);
        const id = body.GetID();
        mutated = true;
        bodyInterface.AddImpulse(id, impulseVec);
        bodyInterface.AddAngularImpulse(id, angularVec);
        if (typeof body.IsActive === 'function' && !body.IsActive()
          && typeof bodyInterface.ActivateBody === 'function')
          bodyInterface.ActivateBody(id);
        markConsumed(frameId);
        return true;
      } catch (error) {
        const base = error instanceof Error
          ? error
          : new Error(String(error ?? 'liquid rigid feedback consumer jolt fault'));
        if (mutated) {
          markConsumed(frameId);
          poisoned = new Error(`liquid rigid feedback consumer jolt fault: ${base.message}`);
          throw poisoned;
        }
        throw base;
      } finally {
        destroyQuiet(Jolt, impulseVec);
        destroyQuiet(Jolt, angularVec);
      }
    } finally {
      applying = false;
    }
  };

  const dispose = () => {
    disposed = true;
  };

  return Object.freeze({ apply, dispose });
}

export const LiquidRigidFeedbackConsumerAbi = Object.freeze({
  MOMENT_REFERENCE,
});
