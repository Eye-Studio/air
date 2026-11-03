import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGeographicPointReference } from './reference/geographic-point-root.mjs';

const normalize = vector => {
  const length = Math.hypot(...vector);
  if (!(length > 0)) throw RangeError('Reference camera basis');
  return vector.map(value => value / length);
};
const offsets = [[0, 0], [-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25]];

/** Independent intended geographic model, NOT an emulation of GPU libm/FMA or
 * a reconstruction of an uncaptured float32 point-frame header. */
export function analyzePrimaryGeographicReference({ sourceBytes, metadata, captures, latitude, longitude } = {}) {
  if (!(sourceBytes instanceof Uint8Array) || sourceBytes.byteLength > 1025 * 1025 * 4
      || !/^[a-f0-9]{64}$/.test(metadata?.sha256 ?? '')
      || createHash('sha256').update(sourceBytes).digest('hex') !== metadata.sha256)
    throw Error('Reference source SHA-256 mismatch');
  if (![latitude, longitude].every(Number.isFinite) || Math.abs(latitude) > 85
      || longitude < -180 || longitude > 180 || !Array.isArray(captures) || !captures.length || captures.length > 16)
    throw RangeError('Explicit reference GPS and bounded captures required');
  const reports = captures.map(({ name, record }) => {
    const u = record?.metadata?.uniforms, m = record?.metrics, pixel = m?.worstDepthPixel;
    if (!Array.isArray(u) || u.length !== 124 || !u.every(Number.isFinite)
        || !m || !pixel || ![m.width, m.height].every(n => Number.isInteger(n) && n > 0)
        || m.width * m.height > 524288 || u[0] !== m.width || u[1] !== m.height || u[2] !== 0
        || !Number.isInteger(pixel.x) || !Number.isInteger(pixel.y) || pixel.x < 0 || pixel.y < 0
        || pixel.x >= m.width || pixel.y >= m.height || ![pixel.candidate, pixel.canonical].every(n => Number.isFinite(n) && n > 0)
        || record.metadata.seed?.enabled !== true || m.seedPositivePixels !== m.width * m.height
        || record.canonicalUnknownPixels !== m.width * m.height || m.hitMissMismatches !== 0
        || !Number.isInteger(u[107]) || !offsets[u[107]] || ![-1, 1].includes(u[119])
        || !(u[7] > 0 && u[7] < 179) || !(u[59] > -12000 && u[89] >= 100000))
      throw Error('Reference needs matching mono capture with complete GPU seed/UNKNOWN witnesses');
    const model = createGeographicPointReference({ bytes: sourceBytes, metadata, radius: u[89] });
    const forward = normalize(u.slice(72, 75)), right = normalize(u.slice(76, 79)), up = normalize(u.slice(80, 83));
    const phase = offsets[u[107]];
    const x = (pixel.x + .5 - u[0] / 2 + phase[0]) / u[1];
    const y = (u[1] / 2 - pixel.y - .5 + phase[1] * u[119]) / u[1];
    const scale = Math.tan(u[7] * Math.PI / 360);
    const direction = normalize(forward.map((value, i) => value + scale * (x * right[i] + y * up[i])));
    const origin = model.geographicOrigin({ latitude, longitude, height: u[59] });
    const end = Math.max(pixel.candidate, pixel.canonical) + 1;
    const reference = model.solve({ origin, direction, end });
    const evaluatedDirection = direction.map(value => value / reference.prefixWitness.directionNormalization);
    const at = distance => model.samplePosition(origin.map((value, i) => value + evaluatedDirection[i] * distance));
    const candidate = at(pixel.candidate), canonical = at(pixel.canonical);
    return { name, datumHeight: u[59], aaPhase: u[107], pixel: { x: pixel.x, y: pixel.y },
      origin, direction: evaluatedDirection, reference,
      accelerated: { distance: pixel.candidate, errorMetres: pixel.candidate - reference.root, fieldResidualMetres: candidate.field },
      canonical: { distance: pixel.canonical, errorMetres: pixel.canonical - reference.root, fieldResidualMetres: canonical.field } };
  });
  return { scope: 'Independent intended geographic f64/bilinear DEM model at saved worst-depth witnesses only. Commanded GPS, captured camera coefficients; NOT exact GPU ray/field-frame emulation, all-pixel accuracy, outward-rounded certificate, HDR or FPS.',
    source: { sha256: metadata.sha256, key: metadata.key ?? null, bytes: sourceBytes.byteLength,
      width: metadata.width, height: metadata.height, verticalCrs: metadata.verticalCrs,
      bindingLimit: 'Permanent source identified from ordinary scene UI; GPU packet/header/sample bytes were not read back.' },
    camera: { latitude, longitude }, reports };
}

export function parseReferenceArgs(args) {
  const result = { captures: [] };
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i + 1];
    if (!value || !['--source-receipt', '--capture', '--latitude', '--longitude'].includes(key))
      throw Error('Usage: --source-receipt file.json --capture pair.json [--capture pair.json] --latitude n --longitude n');
    if (key === '--capture') result.captures.push(value);
    else {
      const field = { '--source-receipt': 'receipt', '--latitude': 'latitude', '--longitude': 'longitude' }[key];
      if (result[field] !== undefined) throw Error('Duplicate reference argument');
      result[field] = value;
    }
  }
  if (!result.receipt?.endsWith('.json') || !result.captures.length || result.captures.length > 16 || result.latitude === undefined
      || result.longitude === undefined || !result.latitude.trim() || !result.longitude.trim())
    throw Error('Explicit source, captures and GPS required');
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const boundedRead = async (path, maximum) => {
      const info = await stat(path);
      if (!info.isFile() || info.size < 1 || info.size > maximum) throw Error('Reference file budget: ' + path);
      const bytes = await readFile(path);
      if (bytes.length < 1 || bytes.length > maximum) throw Error('Reference file changed size: ' + path);
      return bytes;
    };
    const args = parseReferenceArgs(process.argv.slice(2));
    const metadata = JSON.parse((await boundedRead(args.receipt, 16384)).toString('utf8'));
    const sourceBytes = await boundedRead(args.receipt.replace(/\.json$/, '.bin'), 1025 * 1025 * 4);
    const captures = await Promise.all(args.captures.map(async path => ({ name: path,
      record: JSON.parse((await boundedRead(path, 262144)).toString('utf8')) })));
    console.log(JSON.stringify(analyzePrimaryGeographicReference({ sourceBytes, metadata, captures,
      latitude: Number(args.latitude), longitude: Number(args.longitude) }), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
