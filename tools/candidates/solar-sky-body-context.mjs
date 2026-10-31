import { applySolarComposedERPSource } from './solar-composed-erp.mjs';
import { validateSolarSkyBodyDirectionalSource } from './solar-sky-body-directional.mjs';

export const SKY_CAMERA_CONTEXT = 'solarSkyCameraContext';
const BODY_CALL = '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);';
const MODIFIED = { globalReliefPointLocalTrace: 0xce791548, globalReliefTraceSample: 0xbf21c50d };
function hash(text) {
  let value = 2166136261;
  for (const ch of text) value = Math.imul(value ^ ch.charCodeAt(0), 16777619) >>> 0;
  return value;
}

// Keep the complete directional fallback inside the true branch. The false
// branch is the original source, including its original number of field reads.
function scopedDelta(original, derived, name) {
  const a = original.split('\n'), b = derived.split('\n');
  let first = 0, suffix = 0;
  while (first < Math.min(a.length, b.length) && a[first] === b[first]) first++;
  while (suffix < Math.min(a.length, b.length) - first
    && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  const oldLines = a.slice(first, a.length - suffix), newLines = b.slice(first, b.length - suffix);
  if (!newLines.length || (name === 'globalReliefPointLocalTrace' ? oldLines.length !== 0
    : oldLines.length !== 2 || !oldLines.join('\n').includes('return vec4f(globalReliefRadialAltitude'))) {
    throw Error('Sky context composition delta drift: ' + name);
  }
  return [...a.slice(0, first), `  if (${SKY_CAMERA_CONTEXT}) {`, ...newLines, '  }', ...oldLines,
    ...a.slice(a.length - suffix)].join('\n');
}

/** Tools-only source representation of the EXISTING empirical bound. No header
 * cache or cross-query memoization; the same root/body chain serves both modes.
 */
export function applySolarSkyBodyContextSource(source, range) {
  if (typeof source !== 'string' || /\bsolarSkyCameraContext\b/.test(source)) throw Error('Unmodified sky context source required');
  const sky = validateSolarSkyBodyDirectionalSource(source, range);
  const composed = applySolarComposedERPSource(source, range), changes = [];
  for (const [name, expected] of Object.entries(MODIFIED)) {
    const original = range(source, name), derived = range(composed, name);
    if (hash(derived.text) !== expected) throw Error('Sky context composed helper drift: ' + name);
    changes.push({ ...original, replacement: scopedDelta(original.text, derived.text, name) });
  }
  // A body query must not reach the sky caller and alter this scoped mode.
  const functions = new Map([...source.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => [m[1], range(source, m[1]).text]));
  const seen = new Set(), pending = ['intersectGravityBody'];
  while (pending.length) {
    const name = pending.pop(); if (seen.has(name)) continue; seen.add(name);
    if (name === 'getSkyColorInternal') throw Error('Sky context body call graph reenters sky');
    const text = functions.get(name); if (!text) continue;
    const body = text.slice(text.indexOf('{') + 1);
    for (const [callee] of functions) if (new RegExp(`\\b${callee}\\s*\\(`).test(body)) pending.push(callee);
  }
  changes.push({ ...sky, replacement: sky.text.replace(BODY_CALL,
    `  let previousSkyCameraContext = ${SKY_CAMERA_CONTEXT};\n  ${SKY_CAMERA_CONTEXT} = true;\n${BODY_CALL}\n  ${SKY_CAMERA_CONTEXT} = previousSkyCameraContext;`) });
  let result = source;
  for (const change of changes.sort((a, b) => b.start - a.start)) result = result.slice(0, change.start) + change.replacement + result.slice(change.end);
  return `var<private> ${SKY_CAMERA_CONTEXT}: bool = false;\n` + result + '\n' + range(composed, 'parentERPDirectionalTrace').text + '\n';
}

export function applySolarSkyBodyContextGraph(graph, range) {
  const file = 'specular-solar-lighting.wgsl';
  if (graph?.manifest?.entryPoint !== 'specularMain' || graph.manifest.primaryWater !== false
    || graph.manifest.recordType !== 'SpecularCompactPixel' || typeof graph?.files?.[file] !== 'string') {
    throw TypeError('Dry SpecularSolarLighting graph required');
  }
  return { ...graph, files: { ...graph.files, [file]: applySolarSkyBodyContextSource(graph.files[file], range) } };
}
