const keys = ['x', 'y', 'z'];
const finiteVector = (value, name) => {
  if (!value || !keys.every(k => Number.isFinite(value[k]))) throw TypeError(`${name} must be finite`);
  return keys.map(k => value[k]);
};
const cross = ([a, b, c], [x, y, z]) => [b*z-c*y, c*x-a*z, a*y-b*x];
const faultedBodies = new WeakSet();

/** Apply grab velocities at the authored bottom origin, never at the COM by accident. */
export function applyGlassVesselControl({ Jolt, bodyInterface, vesselBody, isStepping, gravity }, intent) {
  if (faultedBodies.has(vesselBody)) throw Error('glass controls blocked after partial Jolt fault');
  if (typeof isStepping !== 'function' || isStepping() !== false) throw Error('glass controls require between-step phase');
  if (typeof intent?.active !== 'boolean') throw TypeError('glass control active must be explicit');
  if (!intent.active) return false;
  const linear = finiteVector(intent.linearVelocity, 'linear velocity');
  const angular = finiteVector(intent.angularVelocity, 'angular velocity');
  if (Math.hypot(...linear) > 1.5 + 1e-12 || Math.hypot(...angular) > Math.PI / 2 + 1e-12) {
    throw RangeError('glass control velocity exceeds authored bounds');
  }
  if (!Jolt?.Vec3 || typeof Jolt.destroy !== 'function'
    || typeof bodyInterface?.SetLinearVelocity !== 'function'
    || typeof bodyInterface?.SetAngularVelocity !== 'function'
    || typeof bodyInterface?.ActivateBody !== 'function') throw TypeError('invalid Jolt controls adapter');
  const snapshot = vesselBody.getSnapshot();
  const bottom = finiteVector(snapshot.position, 'bottom position');
  const center = finiteVector(snapshot.centerOfMass, 'center of mass');
  const lever = bottom.map((v, i) => v - center[i]);
  const offset = cross(angular, lever);
  const comVelocity = linear.map((v, i) => v - offset[i]);
  if (!comVelocity.every(v => Number.isFinite(v) && Number.isFinite(Math.fround(v)))) throw RangeError('glass control velocity overflow');
  const body = vesselBody.body;
  if (!body.IsDynamic()) throw Error('glass controls require dynamic body');
  const id = body.GetID();
  let support = null;
  if (gravity !== undefined) {
    const g = finiteVector(gravity, 'grab gravity');
    const motion = body.GetMotionProperties();
    if (!motion || !Jolt.getPointer(motion) || typeof bodyInterface.AddForce !== 'function')
      throw TypeError('gravity-compensated grab requires live motion properties and AddForce');
    const inverseMass = motion.GetInverseMass(), factor = motion.GetGravityFactor();
    if (!Number.isFinite(inverseMass) || inverseMass <= 0 || !Number.isFinite(factor))
      throw RangeError('invalid grabbed body mass/gravity factor');
    support = g.map(value => -value * factor / inverseMass);
    if (!support.every(value => Number.isFinite(value) && Number.isFinite(Math.fround(value))))
      throw RangeError('grab support force overflow');
  }
  let v, w, force, mutating = false, failure = null;
  try {
    v = new Jolt.Vec3(...comVelocity); w = new Jolt.Vec3(...angular);
    if (support) force = new Jolt.Vec3(...support);
    mutating = true;
    bodyInterface.SetLinearVelocity(id, v);
    bodyInterface.SetAngularVelocity(id, w);
    bodyInterface.ActivateBody(id);
    // A held glass has external hand support; do not disable gravity or teleport.
    if (force) bodyInterface.AddForce(id, force, Jolt.EActivation_Activate);
  } catch (error) {
    failure = error;
    if (mutating) faultedBodies.add(vesselBody);
    throw error;
  } finally {
    const cleanupErrors = [];
    for (const value of [force, w, v]) {
      if (value) { try { Jolt.destroy(value); } catch (error) { cleanupErrors.push(error); } }
    }
    if (cleanupErrors.length) {
      if (mutating) faultedBodies.add(vesselBody);
      throw new AggregateError(failure ? [failure, ...cleanupErrors] : cleanupErrors,
        `glass control cleanup failed${failure ? `: ${failure.message}` : ''}`, { cause: failure ?? cleanupErrors[0] });
    }
  }
  return true;
}
