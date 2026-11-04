// Offline scheduling only: no ray arithmetic is written back to the records.
const STRIDE = 32;

function finite(value, label) {
  if (!Number.isFinite(value)) throw new RangeError(`${label} must be finite`);
  return value;
}

function vector(value, label) {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new TypeError(`${label} must be an explicit three-number array`);
  }
  return Array.from(value, (v) => finite(v, label));
}

/**
 * Fixed key: outward radial cosine bucket * 4 + positive sphere-span bucket.
 * Cosine intervals have width 1/4 on [-1, 1], clamped to buckets 0..7.
 * Span intervals are [0,100), [100,1000), [1000,10000), [10000,+inf) metres.
 * Misses/tangencies have zero span. keys are indexed by ORIGINAL record index.
 * All returned arrays own separate buffers. This is not GPU sorting or SER.
 */
export function orderSecondaryRays(records, geometry) {
  if (!(records instanceof Uint8Array)
      || Object.getPrototypeOf(records) !== Uint8Array.prototype
      || !(records.buffer instanceof ArrayBuffer)) {
    throw new TypeError('records must be an exact, non-shared Uint8Array');
  }
  if (records.byteLength % STRIDE !== 0) throw new RangeError('invalid 32-byte stride');
  if (!geometry || typeof geometry !== 'object') throw new TypeError('geometry is required');
  const { radius, cameraHeight } = geometry;
  if (!(finite(radius, 'radius') > 0) || !(finite(cameraHeight, 'cameraHeight') > 0)) {
    throw new RangeError('radius and cameraHeight must be positive');
  }
  const camera = vector(geometry.cameraPosition, 'cameraPosition');
  const center = vector(geometry.bodyCenter, 'bodyCenter');
  const delta = camera.map((v, i) => finite(v - center[i], 'camera-body delta'));
  const distance = finite(Math.hypot(...delta), 'camera-body distance');
  if (distance === 0) throw new RangeError('camera cannot equal bodyCenter');
  const altitude = finite(radius + cameraHeight, 'camera radius');
  const base = delta.map((v) => (v / distance) * altitude);
  const input = new Uint8Array(records);
  const count = input.length / STRIDE;
  if (count > 0xffffffff) throw new RangeError('too many records');
  const view = new DataView(input.buffer);
  const keys = new Uint8Array(count);
  const bucketCounts = new Uint32Array(32);
  for (let i = 0; i < count; i++) {
    const words = Array.from({ length: 8 }, (_, w) =>
      finite(view.getFloat32(i * STRIDE + w * 4, true), 'ray word'));
    const origin = base.map((v, axis) => finite(v + (words[axis] - camera[axis]), 'body-relative origin'));
    const length = finite(Math.hypot(...origin), 'origin radius');
    if (length === 0) throw new RangeError('ray origin has no radial direction');
    const directionLength = Math.hypot(...words.slice(4, 7));
    if (directionLength === 0) throw new RangeError('zero ray direction');
    const direction = words.slice(4, 7).map((v) => v / directionLength);
    const radial = origin.map((v) => v / length);
    const cosine = Math.max(-1, Math.min(1,
      radial.reduce((sum, v, axis) => sum + v * direction[axis], 0)));
    const incidenceBucket = Math.min(7, Math.floor((cosine + 1) * 4));

    // Scale before squaring, and use the perpendicular distance to avoid
    // subtracting two large nearly equal squared distances at grazing angles.
    const scale = Math.max(length, radius);
    const p = origin.map((v) => v / scale);
    const r = radius / scale;
    const b = p.reduce((sum, v, axis) => sum + v * direction[axis], 0);
    const perpendicular = Math.hypot(
      p[1] * direction[2] - p[2] * direction[1],
      p[2] * direction[0] - p[0] * direction[2],
      p[0] * direction[1] - p[1] * direction[0]);
    const discriminant = (r - perpendicular) * (r + perpendicular);
    let span = 0;
    if (discriminant > 0) {
      const root = Math.sqrt(discriminant);
      const q = -b - (b >= 0 ? root : -root);
      const c = ((length - radius) / scale) * (length / scale + r);
      const other = q === 0 ? 0 : c / q;
      const near = Math.min(q, other);
      const far = Math.max(q, other);
      span = finite(Math.max(0, far - Math.max(0, near)) * scale, 'sphere span');
    }
    const spanBucket = span < 100 ? 0 : span < 1000 ? 1 : span < 10000 ? 2 : 3;
    keys[i] = incidenceBucket * 4 + spanBucket;
    bucketCounts[keys[i]]++;
  }
  const newToOriginal = Uint32Array.from({ length: count }, (_, i) => i);
  newToOriginal.sort((a, b) => keys[a] - keys[b] || a - b);
  const originalToNew = new Uint32Array(count);
  const orderedBytes = new Uint8Array(input.length);
  for (let next = 0; next < count; next++) {
    const original = newToOriginal[next];
    originalToNew[original] = next;
    orderedBytes.set(input.subarray(original * STRIDE, (original + 1) * STRIDE), next * STRIDE);
  }
  return { orderedBytes, newToOriginal, originalToNew, keys, bucketCounts };
}
