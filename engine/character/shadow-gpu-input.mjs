const MAX_F32 = 3.4028234663852886e38;
// Headroom covers rounded products/additions and the leaf bounds padding.
const SAFE_ABSOLUTE_SUM = MAX_F32 / 16;

/**
 * Production preflight for an affine, camera-relative f32 transform.
 * This proves finite arithmetic, not CPU/raster bitwise transform equivalence.
 * The caller must invoke it on its owned packed snapshot before GPU writes.
 */
export function validateCharacterShadowGpuFiniteTransform(pose, model, vertexCount) {
  if (!Number.isSafeInteger(vertexCount) || vertexCount <= 0
      || !(pose instanceof Float32Array) || pose.length !== vertexCount * 5
      || !(model instanceof Float32Array) || model.length !== 16) {
    throw new RangeError('character GPU finite transform shape');
  }
  for (let i = 0; i < 16; i++) {
    if (!Number.isFinite(model[i])) throw new RangeError('character GPU model nonfinite');
  }
  if (model[3] !== 0 || model[7] !== 0 || model[11] !== 0 || model[15] !== 1) {
    throw new RangeError('character GPU transform must be affine');
  }
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < vertexCount * 3; i += 3) {
    const px = pose[i], py = pose[i + 1], pz = pose[i + 2];
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
      throw new RangeError('character GPU position nonfinite');
    }
    x = Math.max(x, Math.abs(px)); y = Math.max(y, Math.abs(py)); z = Math.max(z, Math.abs(pz));
  }
  for (let i = vertexCount * 3; i < pose.length; i++) {
    if (!Number.isFinite(pose[i])) throw new RangeError('character GPU UV nonfinite');
  }
  for (let row = 0; row < 3; row++) {
    const sum = Math.abs(model[row]) * x + Math.abs(model[4 + row]) * y
      + Math.abs(model[8 + row]) * z + Math.abs(model[12 + row]);
    if (!(sum <= SAFE_ABSOLUTE_SUM)) {
      throw new RangeError('character GPU transform exceeds finite arithmetic budget');
    }
  }
  return true;
}
