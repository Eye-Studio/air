const EPS = Number.EPSILON, BASIS_TOLERANCE = 1e-4;
function vector(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw TypeError(name + ' must be a vec3 number record');
  for (const key of ['x', 'y', 'z']) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || typeof descriptor.value !== 'number'
        || !Number.isFinite(descriptor.value)) throw TypeError(name + ' must be a finite vec3 number record');
  }
}
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const result = (includedCells, testedCorners, reason) => Object.freeze({ fraction: includedCells / 64,
  includedCells, totalCells: 64, testedCorners, reason });

/** f64 angular-disc COST proxy only, not terrain-hit/eligible-quad coverage or
 * radiance certification. Mirrors browser proScreenUv's +/-0.5 pixel-center
 * domain. Nonzero coverage indices conservatively enclose ALL four +/-0.25px
 * jitter offsets (and center), avoiding a sample-phase-dependent admission.
 * The numeric margin does not claim portable WGSL transcendental accuracy.
 */
export function estimateAerialBodyCoverage({ camera, center, radius, forward, right, up,
  fov, width, height, coverageSampleIndex = 0 }) {
  vector(camera, 'camera'); vector(center, 'center');
  vector(forward, 'forward'); vector(right, 'right'); vector(up, 'up');
  if (typeof radius !== 'number' || !Number.isFinite(radius) || radius <= .5
      || typeof fov !== 'number' || !Number.isFinite(fov) || !(fov > 0 && fov < 179)
      || !Number.isSafeInteger(width) || width < 1 || width > 16777216
      || !Number.isSafeInteger(height) || height < 1 || height > 16777216
      || !Number.isInteger(coverageSampleIndex) || coverageSampleIndex < 0 || coverageSampleIndex > 4) {
    throw TypeError('Invalid aerial coverage radius/FOV/resolution/sample index');
  }
  if (Math.abs(dot(forward, forward) - 1) > BASIS_TOLERANCE || Math.abs(dot(right, right) - 1) > BASIS_TOLERANCE
      || Math.abs(dot(up, up) - 1) > BASIS_TOLERANCE || Math.abs(dot(forward, right)) > BASIS_TOLERANCE
      || Math.abs(dot(forward, up)) > BASIS_TOLERANCE || Math.abs(dot(right, up)) > BASIS_TOLERANCE) {
    throw TypeError('Orthonormal camera basis required');
  }
  const px = camera.x - center.x, py = camera.y - center.y, pz = camera.z - center.z;
  const distance = Math.hypot(px, py, pz);
  if (!Number.isFinite(distance)) return result(0, 0, 'uncertain-distance');
  if (distance <= radius) return result(0, 0, 'inside-or-on-sphere');
  // Include input-coordinate/subtraction uncertainty; never subtract squared
  // planetary radii. This also makes large rebases conservatively less useful.
  const positionError = 8 * EPS * (Math.abs(camera.x) + Math.abs(camera.y) + Math.abs(camera.z)
    + Math.abs(center.x) + Math.abs(center.y) + Math.abs(center.z) + distance + radius);
  if (!Number.isFinite(positionError) || distance - radius <= positionError || radius <= positionError) {
    return result(0, 0, 'uncertain-distance');
  }
  const ax = -px / distance, ay = -py / distance, az = -pz / distance;
  const innerRadius = radius - positionError;
  const cosine = Math.sqrt(Math.max(0, (distance - innerRadius) / distance * (1 + innerRadius / distance)));
  const scale = Math.tan(fov * Math.PI / 360);
  const perturbation = coverageSampleIndex === 0 ? 0 : scale * .25 / height
    * (Math.hypot(right.x, right.y, right.z) + Math.hypot(up.x, up.y, up.z));
  const corners = new Uint8Array(81);
  for (let y = 0; y <= 8; y++) {
    const v = -(.5 + (height - 1) * y / 8 - .5 * height) / height;
    for (let x = 0; x <= 8; x++) {
      const u = (.5 + (width - 1) * x / 8 - .5 * width) / height;
      const sx = u * scale, sy = v * scale;
      const rx = forward.x + sx * right.x + sy * up.x;
      const ry = forward.y + sx * right.y + sy * up.y;
      const rz = forward.z + sx * right.z + sy * up.z;
      const length = Math.hypot(rx, ry, rz);
      const positive = ax * rx + ay * ry + az * rz;
      // Normalized ray perturbation <= 2e/(length-e). Strict containment with
      // a forward sign test rejects grazing and uncertain corners.
      const roundoff = 128 * EPS * (1 + (Math.abs(ax * rx) + Math.abs(ay * ry) + Math.abs(az * rz)) / length);
      const margin = roundoff + 2 * positionError / distance
        + (length > perturbation ? 2 * perturbation / (length - perturbation) : 2);
      corners[y * 9 + x] = Number(positive > 0 && positive / length > cosine + margin);
    }
  }
  let includedCells = 0;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const index = y * 9 + x;
    if (corners[index] && corners[index + 1] && corners[index + 9] && corners[index + 10]) {
      includedCells++;
    }
  }
  return result(includedCells, 81, 'sphere-cone-cost-proxy');
}
