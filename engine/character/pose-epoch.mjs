export const CHARACTER_POSE_MAX_EPOCH = 0xffffff;

// Exactly representable in f32; zero is reserved for legacy/unversioned probes.
export function requireCharacterPoseEpoch(epoch) {
  if (!Number.isSafeInteger(epoch) || epoch < 0 || epoch > CHARACTER_POSE_MAX_EPOCH) {
    throw new RangeError('poseEpoch must be an integer in 0..16777215');
  }
  return epoch;
}
