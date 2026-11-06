// QA-only single static sky call, on the audited exact-wrap Solar baseline.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { reliefWrapCapture } from './relief-wrap-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const pin = 'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad';
const initializers = '  var mainShadows = 1.0;\n  var reflectionShadows = 1.0;\n';
const wetSky = `    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
`;
const drySky = '    if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }\n';
const fusedSky = `  var sky = false;
  if (waterMode) {
    sky = leaf.status == f32(WATER_SEC_SKY);
  } else {
    sky = leaf.hit.t < 0.0;
  }
  if (sky) {
    let skyColor = getSkyColor(leaf.rd);
    if (waterMode) { return skyColor * waterAttenuation(leaf.waterPath); }
    return skyColor;
  }
`;

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Sky fusion source anchor changed');
  return source.replace(before, after);
}

export function fuseSpecularSkyCallSource(source, range) {
  if (typeof source !== 'string' || createHash('sha256').update(source).digest('hex') !== pin) {
    throw Error('Audited wrapped Solar source required');
  }
  const fn = range(source, 'specularSolarLight');
  if (!Number.isInteger(fn.start) || !Number.isInteger(fn.end)
      || fn.start < 0 || fn.end <= fn.start || source.slice(fn.start, fn.end) !== fn.text
      || !fn.text.startsWith('fn specularSolarLight(')) {
    throw Error('Sky fusion function boundary changed');
  }
  let body = once(fn.text, initializers, initializers + fusedSky);
  body = once(body, wetSky, '');
  body = once(body, drySky, '');
  return source.slice(0, fn.start) + body + source.slice(fn.end);
}

export function fuseSpecularSkyCallCapture(bytes, range) {
  const wrapped = reliefWrapCapture(bytes, range);
  return transformDryStageCapture(wrapped, (code, id) => id === 'specularSolarLighting'
    ? fuseSpecularSkyCallSource(code, range) : code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) {
    throw Error('Usage: ORIGINAL217.airspc NEW.airspc');
  }
  const { builder } = await loadRayTransport('specular');
  const output = fuseSpecularSkyCallCapture(readFileSync(process.argv[2]), builder.functionRange);
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(createHash('sha256').update(output).digest('hex'));
}
