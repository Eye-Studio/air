// QA only: specialize a descriptor predicate already dominated by header validation.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const capturePin = '9a623739d29811164eef11f66247ac9fedff2314606fd676170162bb5eecc5b4';
const solarPin = 'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad';
const tracePin = '48e49a30602a9c909252aff27e0bec2dd7116c2d55eb6ea06c508ae401d3a658';
const rootPin = 'cb6c751867d1f761e9fd4da8e241e811ab79cb20e1bb218844bc1b7040925b21';
const headerPin = '815060b5f951405ece872a3a199c64f036e53640737fd1f69675297e19489086';
const fallback = '  return vec4f(globalReliefField(pos), globalRelief[6], 1e30, 0.0);';

export function reliefDescriptorFallbackSource(source, selector) {
  if (typeof source !== 'string' || sha(source) !== solarPin) throw Error('Exact audited Solar source required');
  if (typeof selector?.functionRange !== 'function' || typeof selector?.selectStageModuleSource !== 'function') {
    throw Error('Canonical selector required');
  }
  const get = (name, pin) => {
    const fn = selector.functionRange(source, name);
    if (!fn || source.slice(fn.start, fn.end) !== fn.text || sha(fn.text) !== pin) throw Error('Audited function range required');
    return fn;
  };
  const trace = get('globalReliefTraceSample', tracePin);
  get('intersectGlobalReliefDistance', rootPin); get('globalReliefHeaderOk', headerPin);
  const marker = '    if (localDescriptor > 0u) {';
  if (trace.text.split(marker).length !== 2 || trace.text.split(fallback).length !== 2) throw Error('Descriptor branch drift');
  const begin = trace.text.indexOf(marker), open = begin + marker.length - 1;
  let end = open + 1, depth = 1;
  while (end < trace.text.length && depth) {
    if (trace.text[end] === '{') depth++;
    if (trace.text[end] === '}') depth--;
    end++;
  }
  if (depth || !trace.text.slice(end).includes(fallback)) throw Error('Descriptor branch boundary');
  const body = trace.text.slice(open + 1, end - 1);
  const rewritten = trace.text.slice(0, begin) + body + trace.text.slice(end).replace(fallback, '');
  const changed = source.slice(0, trace.start) + rewritten + source.slice(trace.end);
  const result = selector.selectStageModuleSource(changed, 'specularMain');
  if (/\bfn\s+globalReliefField\s*\(/.test(result)) throw Error('Whole-field fallback closure survived');
  return result;
}

export function reliefDescriptorFallbackCapture(bytes, selector) {
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer || sha(bytes) !== capturePin) {
    throw Error('Exact qualified regional Expand capture required');
  }
  return transformDryStageCapture(bytes, (code, id) => id === 'specularSolarLighting'
    ? reliefDescriptorFallbackSource(code, selector) : code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const { window } = await loadRayTransport('specular');
  const bytes = reliefDescriptorFallbackCapture(readFileSync(process.argv[2]), window.EngineWgslModuleSelector);
  writeFileSync(process.argv[3], bytes, { flag: 'wx' }); console.log(sha(bytes));
}
