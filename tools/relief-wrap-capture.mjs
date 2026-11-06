// Exact signed-integer index fast path, scoped to audited retained-frame stages.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const pins = new Set([
  '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859',
  '5354b9912c6897d5142152bc2bd9b8e7a01faea11fc76c66b3260939230f336f',
  'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f',
]);
export const RELIEF_WRAP_FAST_PATH = `
  if (width > 0) {
    if (cx >= 0) {
      if (cx < width) { return cx; }
      let next = cx - width;
      if (next < width) { return next; }
    } else if (cx >= -width) {
      return cx + width;
    }
  }
`;
export function reliefWrapSource(source, range) {
  if (typeof source !== 'string' || !pins.has(createHash('sha256').update(source).digest('hex'))) {
    throw Error('Audited relief wrap source required');
  }
  const fn = range(source, 'globalReliefWrapX');
  const anchor = 'fn globalReliefWrapX(cx: i32, width: i32) -> i32 {';
  if (!fn.text.startsWith(anchor)) throw Error('Relief wrap function boundary changed');
  const body = fn.text.replace(anchor, anchor + RELIEF_WRAP_FAST_PATH);
  return source.slice(0, fn.start) + body + source.slice(fn.end);
}
export function reliefWrapCapture(bytes, range) {
  return transformDryStageCapture(bytes, (code, id) =>
    ['specularExpand', 'specularLighting', 'specularSolarLighting'].includes(id)
      ? reliefWrapSource(code, range) : code);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) {
    throw Error('Usage: SOURCE.airspc NEW.airspc');
  }
  const { builder } = await loadRayTransport('specular');
  const output = reliefWrapCapture(readFileSync(process.argv[2]), builder.functionRange);
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(createHash('sha256').update(output).digest('hex'));
}
