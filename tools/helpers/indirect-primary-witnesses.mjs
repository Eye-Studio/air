import { rayBoxDistance } from '../earth-house-sky-fixture.mjs';
import { decodeHalf } from '../dof-prefilter-gpu.mjs';

const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const normalize = a => { const n = Math.hypot(...a); return a.map(v => v / n); };
const vector = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
const tolerance = .03;

/** Independent CPU witnesses for read-back primary geometry, not GI/image acceptance.
 * Only the default unjittered primary projection is admitted. All ray inputs are
 * read from the actual uploaded F32 frame, never its F64 camera metadata.
 */
export function summarizeIndirectPrimaryWitnesses({ frame, geometry, hit, material, width, height } = {}) {
  if (![width, height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 512)
    || !(frame instanceof Float32Array) || ![124, 128].includes(frame.length)
    || !frame.every(Number.isFinite) || frame[0] !== width || frame[1] !== height
    || frame[2] !== 0 || frame[107] !== 0 || !(frame[7] > 0 && frame[7] < 180)) {
    throw new TypeError('Finite uploaded F32 frame, matching bounded dimensions and zero eye/coverage offsets required');
  }
  const count = width * height;
  if (!Buffer.isBuffer(hit) || hit.length !== count * 16
    || !Buffer.isBuffer(material) || material.length !== count * 8) {
    throw new TypeError('Exact tightly packed rgba32float hit and rgba16float material Buffers required');
  }
  if (!geometry || !Array.isArray(geometry.boxes) || geometry.boxes.length > 32
    || !Array.isArray(geometry.spheres) || geometry.spheres.length > 32) {
    throw new TypeError('Bounded current scene geometry required');
  }
  for (const box of geometry.boxes) {
    if (!box || !['center', 'axis_x', 'axis_y', 'axis_z', 'half'].every(k => vector(box[k]))
      || !box.half.every(v => v > 0)) throw new TypeError('Finite nondegenerate box geometry required');
    const axes = [box.axis_x, box.axis_y, box.axis_z];
    for (const axis of axes) if (Math.abs(Math.hypot(...axis) - 1) > 1e-4) throw new TypeError('Unit box axes required');
    if (axes.some((axis, i) => axes.slice(i + 1).some(b => Math.abs(dot(axis, b)) > 1e-4))) {
      throw new TypeError('Orthogonal box axes required');
    }
  }
  const camera = [...frame.slice(4, 7)];
  const forward = [...frame.slice(72, 75)], right = [...frame.slice(76, 79)], up = [...frame.slice(80, 83)];
  const basis = [forward, right, up];
  if (basis.some(a => Math.abs(Math.hypot(...a) - 1) > 1e-4)
    || basis.some((a, i) => basis.slice(i + 1).some(b => Math.abs(dot(a, b)) > 1e-4))) {
    throw new TypeError('Orthonormal uploaded camera basis required');
  }
  const radial = camera.map((v, i) => v - frame[56 + i]);
  if (!(Math.hypot(...radial) > 0)) throw new TypeError('Nonzero camera/body radial up required');
  const bodyUp = normalize(radial);
  // Validate every lane first, including misses and unsampled pixels. A NaN
  // must not disappear behind a classification predicate or witness subsample.
  for (let pixel = 0; pixel < count; pixel++) {
    const h = Array.from({ length: 4 }, (_, c) => hit.readFloatLE(pixel * 16 + c * 4));
    const m = Array.from({ length: 4 }, (_, c) => decodeHalf(material.readUInt16LE(pixel * 8 + c * 2)));
    if (![...h, ...m].every(Number.isFinite) || !Number.isInteger(m[2]) || m[2] < 0 || m[2] > 127
      || !Number.isInteger(m[3]) || (m[3] >= 0 && m[3] >= geometry.spheres.length)
      || m[0] < 0 || m[0] > 1 || m[1] < 0
      || (h[3] >= 0 && Math.abs(Math.hypot(...h.slice(0, 3)) - 1) > .02)) {
      throw new TypeError(`Malformed primary fields at pixel ${pixel}`);
    }
  }
  let floorPixels = 0, skyPixels = 0, otherPixels = 0;
  const house = [];
  for (let pixel = 0; pixel < count; pixel++) {
    if (hit.readFloatLE(pixel * 16 + 12) < 0) { skyPixels++; continue; }
    const flags = decodeHalf(material.readUInt16LE(pixel * 8 + 4));
    const sphereId = decodeHalf(material.readUInt16LE(pixel * 8 + 6));
    const normal = [0, 1, 2].map(c => hit.readFloatLE(pixel * 16 + c * 4));
    if ((flags & 1) && dot(normal, bodyUp) > .5) floorPixels++;
    else if (flags === 0 && sphereId < 0) house.push(pixel);
    else otherPixels++;
  }
  const witnesses = [], errors = [];
  const checks = Math.min(16, house.length), scale = Math.tan(frame[7] * Math.PI / 360);
  for (let sample = 0; sample < checks; sample++) {
    const pixel = house[checks === 1 ? 0 : Math.floor(sample * (house.length - 1) / (checks - 1))];
    const x = pixel % width, y = Math.floor(pixel / width);
    // Exact proScreenUv pixel-center convention: no extra factor of two.
    const uvX = (x + .5 - .5 * width) / height;
    const uvY = -(y + .5 - .5 * height) / height;
    const direction = normalize(forward.map((v, i) => v + uvX * scale * right[i] + uvY * scale * up[i]));
    let expected = Infinity, boxIndex = -1;
    geometry.boxes.forEach((box, i) => {
      const distance = rayBoxDistance(camera, direction, box);
      if (distance < expected) { expected = distance; boxIndex = i; }
    });
    const actual = hit.readFloatLE(pixel * 16 + 12);
    const error = Math.abs(actual - expected), passed = Number.isFinite(expected) && error <= tolerance;
    witnesses.push({ pixel, x, y, hitByteOffset: pixel * 16, materialByteOffset: pixel * 8,
      boxIndex, expected: Number.isFinite(expected) ? expected : null, actual,
      error: Number.isFinite(error) ? error : null, passed });
  }
  if (floorPixels <= 50) errors.push('More than 50 upward gravity-body floor pixels required');
  if (house.length <= 50) errors.push('More than 50 non-sphere unflagged house pixels required');
  if (checks < 8) errors.push('At least 8 independent house distance witnesses required');
  if (witnesses.some(w => !w.passed)) errors.push('House CPU box distances disagree by more than 0.03m or miss');
  return { passed: errors.length === 0, floorPixels, housePixels: house.length, skyPixels, otherPixels,
    checkedHousePixels: checks, matchedHousePixels: witnesses.filter(w => w.passed).length,
    tolerance, bodyUp, witnesses, errors,
    scope: 'Primary house/floor geometry witnesses only; not GI radiance, visual or performance acceptance.' };
}
