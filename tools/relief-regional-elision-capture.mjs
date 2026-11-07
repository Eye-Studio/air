// Offline exact-unit-weight regional elision; no source/detail/trace changes.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_SINGLE_CALL, elideRegionalCoarseParent }
  from '../shaders/webgpu/regional-parent-elision.mjs';
export { REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_SINGLE_CALL };

const capturePin = 'b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d';
const sha = b => createHash('sha256').update(b).digest('hex');
export const REGIONAL_HEIGHT_ELIDED = REGIONAL_HEIGHT_ORIGINAL
  .replace('  let coarse = globalReliefCoarseHeight(lat, lon);\n', '')
  .replaceAll('return coarse;', 'return globalReliefCoarseHeight(lat, lon);')
  .replace('  return mix(coarse, mix(rowA, rowB, f.y), weight);', `  let fine = mix(rowA, rowB, f.y);
  // Keep the original mix for zero/subnormal values and transition weights.
  if (weight == 1.0 && abs(fine) >= 1.17549435e-38) { return fine; }
  return mix(globalReliefCoarseHeight(lat, lon), fine, weight);`);

export function reliefRegionalElisionSource(source, range, { singleCall = false } = {}) {
  if (singleCall) return elideRegionalCoarseParent(source, range);
  if (typeof source !== 'string' || typeof range !== 'function') throw Error('Canonical regional source required');
  const fn = range(source, 'globalReliefPrimaryHeight');
  if (!fn || fn.text !== REGIONAL_HEIGHT_ORIGINAL || source.slice(fn.start, fn.end) !== fn.text) {
    throw Error('Exact canonical primary height required');
  }
  return source.slice(0, fn.start) + (singleCall ? REGIONAL_HEIGHT_SINGLE_CALL : REGIONAL_HEIGHT_ELIDED) + source.slice(fn.end);
}
export function reliefRegionalElisionCapture(bytes, range, options) {
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer || sha(bytes) !== capturePin) {
    throw Error('Exact post-wrap capture required');
  }
  return transformDryStageCapture(bytes, (code, id) =>
    (options?.expandOnly ? id === 'specularExpand' : ['specularExpand', 'specularLighting', 'specularSolarLighting'].includes(id))
      ? reliefRegionalElisionSource(code, range, options) : code);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flags = process.argv.slice(4);
  if (process.argv.length < 4 || flags.length > 2 || new Set(flags).size !== flags.length
      || flags.some(x => !['--single-call', '--expand-only'].includes(x))
      || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc [--single-call] [--expand-only]');
  const { builder } = await loadRayTransport('specular');
  const output = reliefRegionalElisionCapture(readFileSync(process.argv[2]), builder.functionRange,
    { singleCall: flags.includes('--single-call'), expandOnly: flags.includes('--expand-only') });
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(sha(output));
}
