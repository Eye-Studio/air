import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildSolarWitnessBodyReplay } from './solar-witness-body-replay.mjs';
import { unpackSolarWitness } from '../rhi/solar-witness-packet.mjs';
import { qualifyOutwardComponentsPacket } from '../engine/terrain/outward-components-packet.mjs';
import { findFirstFieldBracket } from '../engine/terrain/interval-root-reference.mjs';
import { createWitnessComposedFieldReference } from './candidates/witness-composed-field-reference.mjs';

const LIMIT = 72 * 1024 * 1024 + 256 * 1024 + 12;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

/** A conservative box can become uncertain immediately BEFORE a crossing.
 * Keep its proven-positive prefix unchanged and widen only the unresolved
 * suffix. A strict sign bracket then encloses the FIRST crossing, even if
 * several roots exist inside that bracket. No sampled point retires a prefix.
 */
export function bracketAfterPositivePrefix(reference, traversal, { tMax, tolerance }) {
  if (typeof reference?.sample !== 'function' || typeof reference?.enclose !== 'function'
      || !Number.isFinite(tMax) || !Number.isFinite(tolerance) || tolerance <= 0) throw TypeError('Crossing callbacks/range/tolerance');
  if (traversal.status === 'first-bracket') return traversal;
  if (traversal.status !== 'unresolved' || traversal.reason !== 'no-strict-sign-bracket'
      || traversal.prefixEnd !== traversal.interval[0]) return traversal;
  const lo = traversal.prefixEnd, left = reference.sample(lo);
  if (!(left > 0)) return traversal;
  for (let i = 0; i < 32; i++) {
    const hi = Math.min(tMax, lo + tolerance * 2 ** i);
    if (!(hi > lo) || hi < traversal.interval[1]) continue;
    const bound = reference.enclose([lo, hi]), right = reference.sample(hi);
    if (bound === null || right === null) return traversal;
    if (!Array.isArray(bound) || bound.length !== 2 || !Number.isFinite(right)
        || !bound.every(Number.isFinite) || bound[0] > bound[1]
        || left < bound[0] || left > bound[1] || right < bound[0] || right > bound[1]) throw Error('Crossing enclosure contradiction');
    if (right < 0) return { status: 'first-crossing-enclosure', interval: [lo, hi], bracketFields: [left, right],
      prefixEnd: lo, width: hi - lo, visitedIntervals: traversal.visitedIntervals,
      positiveIntervals: traversal.positiveIntervals, suffixProbes: i + 1, runtimeAdmission: false,
      requestedTolerance: tolerance, withinRequestedTolerance: hi - lo <= tolerance + 8 * Number.EPSILON * Math.max(1, Math.abs(lo), Math.abs(hi)),
      scope: 'First crossing enclosed conditionally on supplied continuous-field bounds, not a unique root or GPU-f32 certificate' };
    if (hi === tMax) break;
  }
  return traversal;
}

/** Uses authenticated capture resources but an independent interval traversal.
 * Neither CPU reconstruction below is claimed to be the exact compiler's f32
 * normalize result. Both are retained so origin rounding is visible, not hidden.
 */
export async function inspectSolarWitnessPointReference(decoded, {
  tRange = [.01, 5400], toleranceMeters = .01,
  maxIntervals = 131072, maxSourceCells = 1048576,
  probes = [5228, 5228.134765625, 5260.230469],
} = {}) {
  if (!Array.isArray(tRange) || tRange.length !== 2 || !tRange.every(Number.isFinite)
      || !(tRange[0] >= 0 && tRange[1] > tRange[0] && tRange[1] <= 1e12)
      || !Number.isFinite(toleranceMeters) || toleranceMeters <= 0
      || !Number.isSafeInteger(maxIntervals) || maxIntervals < 1
      || !Number.isSafeInteger(maxSourceCells) || maxSourceCells < 1
      || !Array.isArray(probes) || probes.length > 64 || !probes.every(Number.isFinite)) {
    throw RangeError('Point reference options');
  }
  // Own options as well as the replay's owned input generation before awaiting.
  const ownedRange = [...tRange], ownedProbes = [...probes];
  const replay = await buildSolarWitnessBodyReplay(decoded, 'baseline');
  const uniforms = new Float32Array(replay.uniforms.slice().buffer);
  const storage = new Float32Array(replay.relief.slice().buffer);
  const descriptor = storage[15], width = storage[descriptor + 11], height = storage[descriptor + 15];
  if (storage[0] !== 3 || !Number.isSafeInteger(descriptor) || descriptor < 16
      || ![width, height].every(v => Number.isSafeInteger(v) && v >= 3 && v <= 1025)
      || descriptor + 40 + width * height > storage.length) throw Error('Captured v3 logical extent');
  // AIRSOL retains allocated GPU capacity, not only the logical v3 payload.
  // The full storage hash remains in the receipt; v3 never samples its tail.
  const relief = storage.slice(0, descriptor + 40 + width * height);
  const qualification = qualifyOutwardComponentsPacket(relief);
  if (!qualification.qualified || relief[0] !== 3) throw Error('Qualified v3 point reference required');
  const position = Array.from(uniforms.subarray(4, 7));
  const center = Array.from(uniforms.subarray(56, 59));
  const relative = position.map((v, i) => v - center[i]);
  const norm = Math.hypot(...relative);
  if (!(norm > 0) || !Number.isFinite(norm)) throw Error('Finite camera radial basis required');
  const up = relative.map(v => v / norm);
  const direction = Array.from(new Float32Array(replay.directions.slice().buffer).subarray(0, 3));
  const origins = {
    'cpu-f64-normalize': position.map((v, i) => v + up[i] * 2),
    'cpu-rounded-normalize': position.map((v, i) => Math.fround(v + Math.fround(Math.fround(up[i]) * 2))),
  };
  const results = Object.fromEntries(Object.entries(origins).map(([name, origin]) => {
    const reference = createWitnessComposedFieldReference({ packet: relief, radius: uniforms[89],
      camera: { position, up, height: uniforms[59] }, origin, direction, maxSourceCells });
    const traversal = findFirstFieldBracket({ sample: reference.sample, enclose: reference.enclose,
      tRange: ownedRange, tolerance: toleranceMeters, maxIntervals });
    const crossing = bracketAfterPositivePrefix(reference, traversal, { tMax: ownedRange[1], tolerance: toleranceMeters });
    return [name, { origin, traversal, crossing, counters: reference.counters(),
      probes: ownedProbes.map(t => ({ t, ...reference.inspect(t) })), domain: reference.domain }];
  }));
  return { schema: 1, runtimeAdmission: false,
    scope: 'Independent front-to-back interval search of continuous stored-f32 point blend and parent fine ERP (fine weight1 only). Not exact GPU-f32, general coarse/fine seams, explicit mesh/mask, image, performance or ordinary renderer acceptance.',
    pixel: replay.header.pixel, captureMetadata: replay.header.metadata,
    inputSha256: { uniform: sha(replay.uniforms), relief: sha(replay.relief), directions: sha(replay.directions) },
    point: { descriptor, width, height, radius: uniforms[89], logicalFloats: relief.length, storageFloats: storage.length,
      logicalSha256: sha(new Uint8Array(relief.buffer)) },
    direction, directionLength: Math.hypot(...direction), tRange: ownedRange, toleranceMeters,
    toleranceUnits: 'Ray parameter; physical bracket width is width * directionLength', maxIntervals, maxSourceCells,
    originPolicy: 'Two CPU approximations, not an observed GPU origin or a portable f32 error enclosure', results };
}

export async function inspectSolarWitnessPointReferenceFile(file, options) {
  const stored = await readFile(resolve(file));
  if (stored.length > LIMIT) throw RangeError('Stored witness byte budget');
  const bytes = new Uint8Array(file.endsWith('.gz') ? gunzipSync(stored, { maxOutputLength: LIMIT }) : stored);
  const decoded = await unpackSolarWitness(bytes);
  return { ...await inspectSolarWitnessPointReference(decoded, options), captureSha256: sha(bytes), storedSha256: sha(stored) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [file, end = '5400', ...extra] = process.argv.slice(2);
  if (!file || extra.length || !end.trim()) throw Error('Usage: solar-witness-point-reference.mjs capture.airsolar[.gz] [tMax]');
  console.log(JSON.stringify(await inspectSolarWitnessPointReferenceFile(file, { tRange: [.01, Number(end)] }), null, 2));
}
