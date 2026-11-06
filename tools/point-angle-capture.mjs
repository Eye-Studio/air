// Source-pinned point-coordinate math probe; no ordinary renderer activation.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { pointAngleMathWGSL } from '../shaders/webgpu/point-angle-math.mjs';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
const pins = new Set([
  '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859',
  '5354b9912c6897d5142152bc2bd9b8e7a01faea11fc76c66b3260939230f336f',
  'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f',
]);
export function pointAngleSource(source, range) {
  if (typeof source !== 'string' || !pins.has(createHash('sha256').update(source).digest('hex'))) throw Error('Audited point angle source required');
  const fn = range(source, 'pointHeightCoordinate');
  const before = 'vec2f(atan2(x, h), atan2(y - s * correction, z + c * correction))';
  if (fn.text.split(before).length !== 2) throw Error('Point coordinate angle boundary changed');
  const body = fn.text.replace(before, 'vec2f(pointBoundedAtan2(x, h), pointBoundedAtan2(y - s * correction, z + c * correction))');
  return source.slice(0, fn.start) + body + source.slice(fn.end) + pointAngleMathWGSL;
}
export function pointAngleCapture(bytes, range) {
  return transformDryStageCapture(bytes, (code, id) =>
    ['specularExpand', 'specularLighting', 'specularSolarLighting'].includes(id) ? pointAngleSource(code, range) : code);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const { builder } = await loadRayTransport('specular');
  const output = pointAngleCapture(readFileSync(process.argv[2]), builder.functionRange);
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(createHash('sha256').update(output).digest('hex'));
}
