const keys = ['x', 'y', 'z'];
const finiteVector = (value, name) => {
  if (!value || !keys.every(k => Number.isFinite(value[k]))) throw TypeError(`${name} must be finite`);
  return keys.map(k => value[k]);
};
const cross = ([a, b, c], [x, y, z]) => [b*z-c*y, c*x-a*z, a*y-b*x];
const faultedBodies = new WeakSet();

/** Apply grab velocities at the authored bottom origin, never at the COM by accident. */
export function applyGlassVesselControl({ Jolt, bodyInterface, vesselBody, isStepping }, intent) {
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
  let v, w, mutating = false;
  try {
    v = new Jolt.Vec3(...comVelocity); w = new Jolt.Vec3(...angular);
    mutating = true;
    bodyInterface.SetLinearVelocity(id, v);
    bodyInterface.SetAngularVelocity(id, w);
    bodyInterface.ActivateBody(id);
  } catch (error) {
    if (mutating) faultedBodies.add(vesselBody);
    throw error;
  } finally {
    if (w) Jolt.destroy(w);
    if (v) Jolt.destroy(v);
  }
  return true;
}
