const HALF_PI = Math.PI / 2;
const own = (object, key, fallback) => {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor) {
    if (fallback !== undefined) return fallback;
    throw TypeError('Missing spherical quad property: ' + key);
  }
  if (!Object.hasOwn(descriptor, 'value')) throw TypeError('Spherical quad requires data properties');
  return descriptor.value;
};
function numbers(value, count, name) {
  if (!Array.isArray(value) || value.length !== count) throw TypeError(name + ' array shape');
  return Array.from({ length: count }, (_, i) => {
    const item = own(value, String(i));
    if (typeof item !== 'number' || !Number.isFinite(item)) throw TypeError(name + ' finite numbers');
    return item;
  });
}

/** Source-aligned spherical latitude/longitude geometry only, in metres/radians.
 * Corners are NW, NE, SW, SE. heightErrorMeters is a caller-established uniform
 * height error against this coarse bilinear field, not an estimated sample error.
 * fan=true covers conforming triangles in the same parameter rectangle whose
 * vertices sample that actual field. It is not a normal, grazing-ray, composed
 * mask, packing or GPU bound. The exact-arithmetic derivation does NOT certify
 * JavaScript transcendentals: arithmeticAllowanceMeters is explicitly heuristic.
 */
export function boundSphericalBilinearQuad(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw TypeError('Spherical quad options');
  const radius = own(options, 'radius');
  const [north, south] = numbers(own(options, 'latitudeRadians'), 2, 'Latitude');
  const [west, east] = numbers(own(options, 'longitudeRadians'), 2, 'Longitude');
  const heights = numbers(own(options, 'heights'), 4, 'Heights');
  const heightErrorMeters = own(options, 'heightErrorMeters', 0), fan = own(options, 'fan', false);
  if (typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0) throw RangeError('Positive finite radius');
  if (typeof heightErrorMeters !== 'number' || !Number.isFinite(heightErrorMeters) || heightErrorMeters < 0) {
    throw RangeError('Nonnegative finite height error');
  }
  if (typeof fan !== 'boolean') throw TypeError('Boolean fan required');
  const dlat = north - south, dlon = east - west;
  if (north > HALF_PI || south < -HALF_PI || !(dlat > 0)) throw RangeError('Ordered nonempty latitude range');
  if (Math.abs(west) > 4 * Math.PI || Math.abs(east) > 4 * Math.PI || !(dlon > 0) || dlon > Math.PI) {
    throw RangeError('Continuous unwrapped longitude span in (0, pi]');
  }
  const radii = heights.map(height => radius + height);
  if (!radii.every(value => Number.isFinite(value) && value > 0)) throw RangeError('Positive finite radial surface');
  const maximumRadius = Math.max(...radii);
  const northSouth = Math.max(Math.abs(heights[2] - heights[0]), Math.abs(heights[3] - heights[1]));
  const eastWest = Math.max(Math.abs(heights[1] - heights[0]), Math.abs(heights[3] - heights[2]));
  const curvatureMeters = (maximumRadius * dlat * dlat + 2 * northSouth * dlat
    + maximumRadius * dlon * dlon + 2 * eastWest * dlon) / 8;
  const corners = Object.freeze(radii.map((r, index) => {
    const lat = index < 2 ? north : south, lon = index % 2 ? east : west;
    const cosLat = Math.cos(lat);
    return Object.freeze({ x: r * cosLat * Math.sin(lon), y: r * Math.sin(lat), z: r * cosLat * Math.cos(lon) });
  }));
  const twist = axis => corners[0][axis] - corners[1][axis] - corners[2][axis] + corners[3][axis];
  const twistMeters = Math.hypot(twist('x'), twist('y'), twist('z')) / 4;
  // Scale includes cancellation in R+h and absolute angle reduction. This is a
  // deliberately generous f64 operation allowance, NOT a libm error certificate.
  const scale = Math.max(radius, ...heights.map(Math.abs), heightErrorMeters, maximumRadius);
  const arithmeticAllowanceMeters = Math.max(256 * Number.MIN_VALUE,
    256 * Number.EPSILON * scale * (1 + Math.abs(north) + Math.abs(south) + Math.abs(west) + Math.abs(east)));
  const positionErrorMeters = (fan ? 2 : 1) * (heightErrorMeters + curvatureMeters) + twistMeters + arithmeticAllowanceMeters;
  if (![curvatureMeters, twistMeters, arithmeticAllowanceMeters, positionErrorMeters].every(Number.isFinite)
    || !corners.every(corner => Object.values(corner).every(Number.isFinite))) throw RangeError('Spherical quad arithmetic overflow');
  return Object.freeze({ corners, curvatureMeters, twistMeters, heightErrorMeters, arithmeticAllowanceMeters, positionErrorMeters });
}
