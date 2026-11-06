// QA-only column reuse on the audited published exact-wrap baseline.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { reliefWrapCapture } from './relief-wrap-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const pins = new Set([
  '7e75943e8f7f1015dac3e8dcf34cf01cc97863774b86afec3aa8129970b4d09b',
  '1f254018f3d83ba7d7889ec84a19fb5601547137709a1f870d5cb753d61e36e0',
  'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad',
]);
function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Relief column reuse source anchor changed');
  return text.replace(before, after);
}
export function reliefColumnReuseSource(source, range) {
  if (typeof source !== 'string' || !pins.has(createHash('sha256').update(source).digest('hex'))) {
    throw Error('Audited wrapped column source required');
  }
  const texel = range(source, 'globalReliefTexel');
  let helper = once(texel.text, 'fn globalReliefTexel(', 'fn globalReliefWrappedTexel(');
  helper = once(helper, 'globalReliefWrapX(cx, width)', 'cx');
  const coarse = range(source, 'globalReliefCoarseHeight');
  let body = once(coarse.text,
    '  let rowA = globalReliefTexel(ix, iy, width, height)',
    '  let column0 = globalReliefWrapX(ix, width);\n'
      + '  let column1 = globalReliefWrapX(ix + 1, width);\n'
      + '  let rowA = globalReliefWrappedTexel(column0, iy, width, height)');
  for (const [before, after] of [
    ['globalReliefTexel(ix + 1, iy, width, height)',
      'globalReliefWrappedTexel(column1, iy, width, height)'],
    ['globalReliefTexel(ix, min(height - 1, iy + 1), width, height)',
      'globalReliefWrappedTexel(column0, min(height - 1, iy + 1), width, height)'],
    ['globalReliefTexel(ix + 1, min(height - 1, iy + 1), width, height)',
      'globalReliefWrappedTexel(column1, min(height - 1, iy + 1), width, height)'],
  ]) body = once(body, before, after);
  const replaced = source.slice(0, coarse.start) + body + source.slice(coarse.end);
  return once(replaced, texel.text, texel.text + '\n\n' + helper);
}
export function reliefColumnReuseCapture(bytes, range) {
  const wrapped = reliefWrapCapture(bytes, range);
  return transformDryStageCapture(wrapped, (code, id) =>
    ['specularExpand', 'specularLighting', 'specularSolarLighting'].includes(id)
      ? reliefColumnReuseSource(code, range) : code);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) {
    throw Error('Usage: ORIGINAL217.airspc NEW.airspc');
  }
  const { builder } = await loadRayTransport('specular');
  const output = reliefColumnReuseCapture(readFileSync(process.argv[2]), builder.functionRange);
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(createHash('sha256').update(output).digest('hex'));
}
