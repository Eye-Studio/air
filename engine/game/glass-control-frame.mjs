import { advanceVesselPose } from '../water/vessel.mjs';
import { packLiquidMotionParameters } from '../water/motion-packet.mjs';

/** Prepare a bounded speculative frame; only GPU feedback may commit scene pose. */
export function prepareGlassControlFrame(scene, intent, dt) {
  if (scene?.coordinateSpace !== 'solver-local') throw new TypeError('glass controls require a solver-local scene');
  const step = scene.fixedStep;
  if (!Number.isFinite(step) || step <= 0 || step > 1) throw new RangeError('invalid glass fixed step');
  if (!Number.isFinite(dt) || dt <= 0 || dt > step * 16) throw new RangeError('glass frame requires 1..16 positive substeps');
  const steps = Math.ceil(dt / step), subDt = dt / steps;
  const angular = intent?.angularVelocity ?? { x: 0, y: 0, z: 0 };
  const angularPath = Math.hypot(angular.x, angular.y, angular.z) * subDt;
  const trial = structuredClone(scene.vessel), packets = [];
  for (let i = 0; i < steps; i++) {
    const q = trial.pose.orientation;
    const committedPreviousQuaternion = new Float32Array([q.x, q.y, q.z, q.w]);
    advanceVesselPose(trial, intent, subDt);
    const packet = packLiquidMotionParameters({ vessel: trial, dt: subDt,
      gravity: { x: 0, y: -9.81, z: 0 }, radius: scene.radius,
      tolerance: scene.tolerance, authoredAngularPath: angularPath, committedPreviousQuaternion, floorY: scene.floorY });
    if (i > 0) {
      const previous = packets[i - 1];
      const positionMatches = [0, 1, 2].every(k => packet[12 + k] === previous[20 + k]);
      const same = [0, 1, 2, 3].every(k => packet[16 + k] === previous[24 + k]);
      const opposite = [0, 1, 2, 3].every(k => packet[16 + k] === -previous[24 + k]);
      if (!positionMatches || !(same || opposite)) throw new RangeError('discontinuous speculative vessel frame');
    }
    packets.push(packet);
    trial.pose = { position: { x: packet[20], y: packet[21], z: packet[22] },
      orientation: { x: packet[24], y: packet[25], z: packet[26], w: packet[27] } };
  }
  return packets;
}
