// Offline candidate: reuse the published whole-field bound, not a local footprint bound.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const capturePin = 'b22375741fae11784c1db0387adbd7d521e2ad518842931fed584a8119865d7d';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const anchor = '  for (var i = 0; i < stepLimit; i = i + 1) {';
export const GLOBAL_RELIEF_EXIT_CHECK = `  // A full-field exclusion ball can cross point-grid boundaries safely.
  // Include the largest hit tolerance on the remaining interval.
  if (globalRelief[0] >= 3.0) {
    let exitTolerance = max(0.05, max(abs(t), abs(tExit)) * 1.0e-6);
    let exitBound = globalRelief[6] * rdLen * (tExit - t) * 1.00001;
    if (f > exitBound + exitTolerance) {
      let exitField = globalReliefField(ro + rd * t);
      if (exitField > exitBound + exitTolerance) { return miss; }
    }
  }
`;

export function reliefGlobalExitSource(source, range) {
  if (typeof source !== 'string' || typeof range !== 'function'
      || source.includes('let exitBound =')) throw Error('Fresh canonical relief source required');
  const root = range(source, 'intersectGlobalReliefDistance');
  if (!root || source.slice(root.start, root.end) !== root.text
      || root.text.split(anchor).length !== 2
      || !root.text.includes('  var f = trace.x;')
      || !root.text.includes('if (abs(f) <= max(0.05, abs(t) * 1.0e-6))')) {
    throw Error('Canonical initial field/tolerance/loop required');
  }
  const next = root.text.replace(anchor, GLOBAL_RELIEF_EXIT_CHECK + anchor);
  return source.slice(0, root.start) + next + source.slice(root.end);
}

export function reliefGlobalExitCapture(bytes, range) {
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer
      || sha(bytes) !== capturePin) throw Error('Exact post-wrap capture required');
  return transformDryStageCapture(bytes, (code, id) =>
    ['specularExpand', 'specularLighting', 'specularSolarLighting'].includes(id)
      ? reliefGlobalExitSource(code, range) : code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) {
    throw Error('Usage: SOURCE.airspc NEW.airspc');
  }
  const { builder } = await loadRayTransport('specular');
  const output = reliefGlobalExitCapture(readFileSync(process.argv[2]), builder.functionRange);
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(sha(output));
}
