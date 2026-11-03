// Independent continuous f64 model. No interval rounding or GPU-f32 certificate.
const RAD = Math.PI / 180;
const SCOPE = 'f64 continuous-model sufficient condition; not outward-rounded or a GPU-f32 first-crossing certificate';
const norm = (p) => Math.hypot(...p);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const finiteVector = (p) => (Array.isArray(p) || ArrayBuffer.isView(p)) && p.length === 3 && [...p].every(Number.isFinite);
function requireCondition(ok, message) {
  if (!ok) throw new Error(message);
}
const unwrap = (longitude, center) => longitude + 360 * Math.round((center - longitude) / 360);

export function createGeographicPointReference({ bytes, metadata, radius = 6371000, blendCells = 32 }) {
  requireCondition(metadata && bytes instanceof Uint8Array, 'metadata and Uint8Array bytes required');
  const { width, height: rows, origin, step } = metadata;
  requireCondition(metadata.grid === 'PixelIsPoint' && metadata.dataType === 'float32-le'
    && metadata.horizontalCrs === 4326 && metadata.verticalCrs === 3855 && metadata.units === 'metres', 'unsupported metadata format');
  requireCondition([width, rows].every((n) => Number.isInteger(n) && n >= 3 && n <= 1025), 'invalid dimensions');
  requireCondition(Array.isArray(origin) && origin.length === 2 && origin.every(Number.isFinite)
    && Array.isArray(step) && step.length === 2 && step.every(Number.isFinite)
    && step[0] > 0 && step[1] < 0, 'invalid origin/steps');
  requireCondition(Number.isFinite(radius) && radius > 12000 && Number.isInteger(blendCells) && blendCells >= 0
    && 2 * blendCells < Math.min(width - 1, rows - 1), 'invalid radius/blend core');
  const [west, north] = origin;
  const [dx, dy] = step;
  const east = west + dx * (width - 1);
  const south = north + dy * (rows - 1);
  requireCondition(west >= -180 && west <= 180 && Number.isFinite(east) && east > west && east - west < 180
    && south > -90 && north < 90 && south < north, 'invalid geographic domain');
  requireCondition(bytes.byteLength === width * rows * 4, 'invalid byte length');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const values = new Float64Array(width * rows);
  let maxNeighborDx = 0;
  let maxNeighborDy = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const v = view.getFloat32(i * 4, true);
      requireCondition(Number.isFinite(v) && v >= -12000 && v <= 10000, 'invalid source height');
      values[i] = v;
      if (x) maxNeighborDx = Math.max(maxNeighborDx, Math.abs(v - values[i - 1]));
      if (y) maxNeighborDy = Math.max(maxNeighborDy, Math.abs(v - values[i - width]));
    }
  }
  const center = (west + east) / 2;
  const cosMaxAbsLatitude = Math.cos(Math.max(Math.abs(south), Math.abs(north)) * RAD);
  const angularHeightGradientBound = Math.hypot(maxNeighborDy / Math.abs(dy * RAD),
    maxNeighborDx / (dx * RAD * cosMaxAbsLatitude));
  requireCondition(Number.isFinite(angularHeightGradientBound), 'uncertain gradient');
  function coordinate(position) {
    requireCondition(finiteVector(position), 'nonfinite position');
    const r = norm(position);
    const horizontal = Math.hypot(position[0], position[2]);
    requireCondition(Number.isFinite(r) && r > 0 && horizontal > 1e-9, 'singular or nonfinite position norm');
    const latitude = Math.atan2(position[1], horizontal) / RAD;
    const longitude = unwrap(Math.atan2(position[0], position[2]) / RAD, center);
    requireCondition(Math.abs(longitude - center) < 180 - 1e-10, 'ambiguous longitude unwrap');
    return [(longitude - west) / dx, (latitude - north) / dy];
  }
  function checkCore(c, margin = 1e-9) {
    requireCondition(c[0] > blendCells + margin && c[0] < width - 1 - blendCells - margin
      && c[1] > blendCells + margin && c[1] < rows - 1 - blendCells - margin, 'outside strict pure core');
  }
  function samplePosition(position) {
    const c = coordinate(position);
    checkCore(c);
    const x = Math.floor(c[0]);
    const y = Math.floor(c[1]);
    const u = c[0] - x;
    const v = c[1] - y;
    const i = y * width + x;
    const a = values[i] * (1 - u) + values[i + 1] * u;
    const b = values[i + width] * (1 - u) + values[i + width + 1] * u;
    const h = a * (1 - v) + b * v;
    return { field: norm(position) - radius - h, height: h, coordinate: c };
  }
  function geographicOrigin({ latitude, longitude, height: h }) {
    requireCondition([latitude, longitude, h].every(Number.isFinite) && Math.abs(latitude) < 90
      && Math.abs(longitude) <= 180 && radius + h > 0, 'invalid geographic origin');
    const lat = latitude * RAD;
    const lon = longitude * RAD;
    const r = radius + h;
    return [r * Math.cos(lat) * Math.sin(lon), r * Math.sin(lat), r * Math.cos(lat) * Math.cos(lon)];
  }
  function solve({ origin: o, direction, end }) {
    requireCondition(finiteVector(o) && finiteVector(direction), 'nonfinite ray');
    const length = norm(direction);
    requireCondition(Math.abs(length - 1) <= 1e-8, 'direction must be unit length');
    requireCondition(Number.isFinite(end) && end > 0 && end <= 50000, 'invalid end');
    // Normalize accepted near-unit inputs so the analytic unit-ray formulas apply.
    const d = Array.from(direction, (v) => v / length);
    const at = (t) => Array.from(o, (v, i) => v + t * d[i]);
    const od = dot(o, d);
    const radialMinimumT = Math.max(0, Math.min(end, -od));
    const rmin = norm(at(radialMinimumT));
    requireCondition(Number.isFinite(rmin) && rmin > 1e-9 && end / rmin < Math.PI / 2, 'singular or unbounded angular prefix');
    const horizontalSpeed2 = d[0] ** 2 + d[2] ** 2;
    const horizontalDot = o[0] * d[0] + o[2] * d[2];
    const horizontalMinimumT = horizontalSpeed2 > 0 ? Math.max(0, Math.min(end, -horizontalDot / horizontalSpeed2)) : 0;
    const hp = at(horizontalMinimumT);
    const horizontalMinimum = Math.hypot(hp[0], hp[2]);
    requireCondition(horizontalMinimum > Math.max(1e-8, 128 * Number.EPSILON * norm(o)), 'singular horizontal prefix');
    const A = d[1] * (o[0] ** 2 + o[2] ** 2) - o[1] * horizontalDot;
    const B = d[1] * horizontalDot - o[1] * horizontalSpeed2;
    requireCondition([A, B].every(Number.isFinite), 'uncertain latitude extrema');
    const criticalTimes = [0, end];
    const tcrit = -A / B;
    if (Number.isFinite(tcrit) && tcrit > 0 && tcrit < end) criticalTimes.push(tcrit);
    const coordinates = criticalTimes.map((t) => coordinate(at(t)));
    const gridMargin = 1e-9 + 128 * Number.EPSILON * Math.max(width, rows);
    coordinates.forEach((c) => checkCore(c, gridMargin));
    const longitudes = coordinates.map((c) => west + c[0] * dx);
    // Constant-sign longitude derivative plus <pi angular travel excludes a hidden wrap.
    requireCondition(Math.max(...longitudes) - Math.min(...longitudes) < 180 - 1e-8
      && end / horizontalMinimum < Math.PI / 2, 'ambiguous longitude prefix');
    const cross = [o[1] * d[2] - o[2] * d[1], o[2] * d[0] - o[0] * d[2], o[0] * d[1] - o[1] * d[0]];
    const K = norm(cross);
    const radialDerivativeUpper = (od + end) / norm(at(end));
    const heightDerivativeBound = K / rmin ** 2 * angularHeightGradientBound;
    const f64Margin = 1e-12 + 256 * Number.EPSILON * (1 + Math.abs(radialDerivativeUpper) + heightDerivativeBound);
    const fieldDerivativeUpper = radialDerivativeUpper + heightDerivativeBound + f64Margin;
    requireCondition(Number.isFinite(fieldDerivativeUpper) && fieldDerivativeUpper < -1e-6, 'derivative condition uncertain');
    const first = samplePosition(o).field;
    const last = samplePosition(at(end)).field;
    requireCondition(first > 0 && last < 0, 'requires F0 > 0 and Fend < 0');
    let low = 0;
    let high = end;
    let iterations = 0;
    for (; iterations < 60; iterations++) {
      const mid = low + (high - low) / 2;
      if (mid === low || mid === high) break;
      const f = samplePosition(at(mid)).field;
      if (f > 0) low = mid;
      else high = mid;
    }
    const root = low + (high - low) / 2;
    return { root, bracket: [low, high], residual: samplePosition(at(root)).field,
      prefixWitness: { scope: SCOPE, interval: [0, end], allPrefixPureCore: true,
        strictlyDecreasing: true, coordinateRanges: [0, 1].map((i) => [Math.min(...coordinates.map((c) => c[i])), Math.max(...coordinates.map((c) => c[i]))]),
        criticalTimes, angularHeightGradientBound, maxNeighborDx, maxNeighborDy, cosMaxAbsLatitude,
        K, rmin, radialMinimumT, horizontalMinimum, radialDerivativeUpper,
        heightDerivativeBound, fieldDerivativeUpper, f64Margin, gridMargin,
        endpointFields: [first, last], iterations, directionNormalization: length } };
  }
  return { samplePosition, geographicOrigin, solve };
}
