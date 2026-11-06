// QA-only control-flow probe on top of the published exact-wrap baseline.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { reliefWrapCapture } from './relief-wrap-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
const pins = new Set([
  '7e75943e8f7f1015dac3e8dcf34cf01cc97863774b86afec3aa8129970b4d09b',
  'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad',
]);
function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('ERP validation source anchor changed');
  return text.replace(before, after);
}
export function deferERPRowValidationSource(source, range) {
  if (typeof source !== 'string' || !pins.has(createHash('sha256').update(source).digest('hex'))) {
    throw Error('Audited wrapped ERP source required');
  }
  const fn = range(source, 'parentERPDirectionalTrace');
  let body = once(fn.text, '  var dx = vec2f(1e30, -1e30);',
    '  var validRows = true;\n  var dx = vec2f(1e30, -1e30);');
  body = once(body,
    '    if (!(all(row >= vec4f(-12000.0)) && all(row <= vec4f(10000.0)))) { return invalid; }',
    '    validRows = validRows && all(row >= vec4f(-12000.0)) && all(row <= vec4f(10000.0));');
  body = once(body, '  let east = normalize(cross(vec3f(0.0, 1.0, 0.0), direction));',
    '  if (!validRows) { return invalid; }\n  let east = normalize(cross(vec3f(0.0, 1.0, 0.0), direction));');
  return source.slice(0, fn.start) + body + source.slice(fn.end);
}
export function deferERPRowValidationCapture(bytes, range) {
  const wrapped = reliefWrapCapture(bytes, range);
  return transformDryStageCapture(wrapped, (code, id) =>
    ['specularExpand', 'specularSolarLighting'].includes(id)
      ? deferERPRowValidationSource(code, range) : code);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) {
    throw Error('Usage: ORIGINAL217.airspc NEW.airspc');
  }
  const { builder } = await loadRayTransport('specular');
  const output = deferERPRowValidationCapture(readFileSync(process.argv[2]), builder.functionRange);
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(createHash('sha256').update(output).digest('hex'));
}
