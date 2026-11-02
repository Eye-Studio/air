/** CPU coordinate/snap error policy for the supported global/fine/single-point
 * sampler chain. A conservative operation-count allowance, NOT interval/libm
 * or GPU-f32 certification. It makes approximation stricter, not cheaper.
 */
export function reliefSourceNumericError({ radius, minimumHeight, maximumHeight, slopeBound, rectangle, point = null }) {
  const values = [radius, minimumHeight, maximumHeight, slopeBound,
    rectangle?.west, rectangle?.east, rectangle?.south, rectangle?.north];
  if (values.some(n => typeof n !== 'number' || !Number.isFinite(n)) || radius < 100000
    || minimumHeight > maximumHeight || radius + minimumHeight <= 0 || slopeBound < 1 || slopeBound > 10000)
    throw RangeError('Source numeric policy domain');
  const unit = Number.EPSILON / 2, gamma = n => n * unit / (1 - n * unit);
  const magnitude = 1080 + Math.max(Math.abs(rectangle.west), Math.abs(rectangle.east), 180)
    + Math.max(Math.abs(rectangle.south), Math.abs(rectangle.north), 90);
  // Longitude wrap uses +/-180,360,540; source coordinate scaling follows it.
  // Layer/corner construction and query coordinates are counted separately.
  const coordinateDegrees = gamma(32) * magnitude;
  const scale = Math.max(Math.abs(minimumHeight), Math.abs(maximumHeight));
  const coordinateMeters = 4 * slopeBound * (radius + scale) * Math.PI / 180 * coordinateDegrees;
  const mixMeters = gamma(128) * 8 * Math.max(1, scale);
  let snapMeters = 0;
  if (point) {
    const { neighborDeltaX, neighborDeltaY, blendCells } = point;
    if (![neighborDeltaX, neighborDeltaY, blendCells].every(n => typeof n === 'number' && Number.isFinite(n))
      || neighborDeltaX < 0 || neighborDeltaY < 0 || blendCells < 1) throw RangeError('Source point snap policy');
    // Canonical sampleGrid snaps each coordinate within1e-9 of a source node.
    // Include both raw bilinear slope and smoothstep derivative<=1.5 per axis.
    snapMeters = 2e-9 * (neighborDeltaX + neighborDeltaY + 3 * (maximumHeight - minimumHeight) / blendCells);
  }
  const allowanceMeters = coordinateMeters + mixMeters + snapMeters;
  if (![coordinateMeters, mixMeters, snapMeters, allowanceMeters].every(Number.isFinite)) throw RangeError('Source numeric policy overflow');
  return Object.freeze({ allowanceMeters, coordinateDegrees, coordinateMeters, mixMeters, snapMeters,
    arithmeticCertified: false, gpuAdmitted: false,
    scope: 'CPU bounded-operation/snap policy only; not a formal floating interval or GPU projection error bound' });
}
