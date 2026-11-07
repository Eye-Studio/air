// QA-only workgroup-uniform validation, never cached geometry or per-ray state.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const capturePin = '9a623739d29811164eef11f66247ac9fedff2314606fd676170162bb5eecc5b4';
const solarPin = 'f811fd5d48ca0423f9bed52434955b253354448301bf25160da12c823242d3ad';
export const HEADER_SHARED_DECLARATION = '\nvar<workgroup> qaReliefHeaderValid: bool;\n';
export const HEADER_PREFLIGHT = `
  if (qaLocalIndex == 0u) {
    qaReliefHeaderValid = globalReliefHeaderOk();
  }
  workgroupBarrier();
`;
export const ORIGINAL_ENTRY = 'fn specularMain(@builtin(global_invocation_id) gid: vec3u) {';
export const SHARED_ENTRY = 'fn specularMain(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) qaLocalIndex: u32) {';
export const ORIGINAL_ENABLED = 'fn globalReliefEnabled() -> bool {\n  return globalReliefHeaderOk();\n}';
export const SHARED_ENABLED = 'fn globalReliefEnabled() -> bool {\n  return qaReliefHeaderValid;\n}';

export function reliefWorkgroupHeaderSource(source, range) {
  if (typeof source !== 'string' || sha(source) !== solarPin || typeof range !== 'function') {
    throw Error('Exact immutable captured Solar and selector required');
  }
  const enabled = range(source, 'globalReliefEnabled'), entry = range(source, 'specularMain');
  if (!enabled || enabled.text !== ORIGINAL_ENABLED || source.slice(enabled.start, enabled.end) !== enabled.text
      || !entry || !entry.text.startsWith(ORIGINAL_ENTRY) || source.slice(entry.start, entry.end) !== entry.text
      || !source.slice(0, entry.start).endsWith('@compute @workgroup_size(8, 8)\n')) {
    throw Error('Exact enabled function and 8x8 compute entry required');
  }
  const edits = [{ ...enabled, text: SHARED_ENABLED },
    { ...entry, text: entry.text.replace(ORIGINAL_ENTRY, SHARED_ENTRY + HEADER_PREFLIGHT) }];
  let result = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result + HEADER_SHARED_DECLARATION;
}

export function reliefWorkgroupHeaderCapture(bytes, range) {
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer || sha(bytes) !== capturePin) {
    throw Error('Exact qualified regional Expand capture required');
  }
  return transformDryStageCapture(bytes, (code, id) => id === 'specularSolarLighting'
    ? reliefWorkgroupHeaderSource(code, range) : code);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const { builder } = await loadRayTransport('specular');
  const bytes = reliefWorkgroupHeaderCapture(readFileSync(process.argv[2]), builder.functionRange);
  writeFileSync(process.argv[3], bytes, { flag: 'wx' }); console.log(sha(bytes));
}
