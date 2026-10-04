import { createVesselMotion, vesselMotionChangesGeometry } from './vessel-motion.mjs';
import { resolveTranslatingVesselContact } from './translating-contact-response.mjs';
import { resolveRotatingVesselContact } from './rotating-contact-response.mjs';

/** Axial spin changes material velocity, not the round frictionless collider.
 * An enabled static world floor always uses remaining-time CCD, including
 * pure translation, so glass and floor share one truncated sweep window.
 */
export function resolveVesselContact(vessel, options = {}) {
  const { dt, origin = { x: 0, y: 0, z: 0 }, tolerance = 1e-7 } = options;
  const motion = createVesselMotion(vessel, dt, origin);
  if (options.floorY !== undefined || vesselMotionChangesGeometry(vessel, motion, tolerance)) {
    return resolveRotatingVesselContact(vessel, options);
  }
  const geometricVessel = { ...vessel, pose: { ...vessel.pose,
    orientation: vessel.previousPose.orientation }, angularVelocity: { x: 0, y: 0, z: 0 } };
  return resolveTranslatingVesselContact(geometricVessel, options);
}
