const RAD = Math.PI / 180;
const finite = value => typeof value === 'number' && Number.isFinite(value);

/** Ideal bilinear source-gradient diagnostic, in metres per radian. Not a
 * radius-scaled spatial bound, blended-field bound or GPU-f32 certificate.
 * Rectangle endpoints are source nodes: cells [x0,x1) x [y0,y1).
 * Synchronous scan; no input arrays or mutable metadata are retained.
 */
export function boundSphericalSourceGradient({ grid, rectangle } = {}) {
  if (!grid || grid.horizontalCrs !== 4326 || grid.verticalCrs !== 3855 || grid.grid !== 'PixelIsPoint') {
    throw TypeError('Gradient requires EPSG:4326/3855 PixelIsPoint');
  }
  const { width, height, samples, origin, step } = grid;
  if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)) {
    throw RangeError('Gradient source dimensions');
  }
  if (!(samples instanceof Float32Array || samples instanceof Float64Array)
      || !(samples.buffer instanceof ArrayBuffer) || samples.length !== width * height
      || samples.byteLength !== width * height * samples.BYTES_PER_ELEMENT) {
    throw TypeError('Gradient requires nonshared attached float samples of exact shape');
  }
  if (!Array.isArray(origin) || !Array.isArray(step) || origin.length !== 2 || step.length !== 2
      || ![...origin, ...step].every(finite)) throw TypeError('Gradient geographic frame');
  const [lon, lat] = origin, [dx, dy] = step;
  const east = lon + dx * (width - 1), south = lat + dy * (height - 1);
  if (!(dx > 0 && dy < 0) || dx * (width - 1) > 5 || -dy * (height - 1) > 5
      || Math.abs(lon) > 360 || Math.abs(east) > 360 || lat > 85 || south < -85
      || !(east > lon && south < lat) || !(dx * RAD > 0 && -dy * RAD > 0)) {
    throw RangeError('Gradient nonpolar local domain');
  }
  if (!rectangle) throw TypeError('Gradient source rectangle');
  const { x0, y0, x1, y1 } = rectangle;
  if (![x0, y0, x1, y1].every(Number.isInteger)
      || !(x0 >= 0 && y0 >= 0 && x1 < width && y1 < height && x1 > x0 && y1 > y0)) {
    throw RangeError('Gradient aligned rectangle');
  }
  for (const value of samples) if (!finite(value)) throw RangeError('Nonfinite gradient source height');
  let maxLat = 0, maxLon = 0, minimum = Infinity, maximum = -Infinity;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const a = samples[y * width + x], b = samples[y * width + x + 1];
    const c = samples[(y + 1) * width + x], d = samples[(y + 1) * width + x + 1];
    // dh/dlat is linear in longitude, dh/dlon is linear in latitude.
    // Each endpoint derivative occurs twice among the four cell corners.
    maxLat = Math.max(maxLat, Math.abs((c - a) / (dy * RAD)), Math.abs((d - b) / (dy * RAD)));
    maxLon = Math.max(maxLon, Math.abs((b - a) / (dx * RAD)), Math.abs((d - c) / (dx * RAD)));
    minimum = Math.min(minimum, a, b, c, d); maximum = Math.max(maximum, a, b, c, d);
  }
  if (!finite(maxLat) || !finite(maxLon)) throw RangeError('Gradient derivative overflow');
  return Object.freeze({
    latitudeRadians: Object.freeze([(lat + dy * y1) * RAD, (lat + dy * y0) * RAD]),
    longitudeRadians: Object.freeze([(lon + dx * x0) * RAD, (lon + dx * x1) * RAD]),
    maxAbsLatitudeDerivative: maxLat, maxAbsLongitudeDerivative: maxLon,
    minimumHeight: minimum, maximumHeight: maximum, cells: (x1 - x0) * (y1 - y0),
  });
}
