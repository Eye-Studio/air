import { createOpticalDepthConsumerWGSL, OPTICAL_DEPTH_MODEL_VERSION } from '../../shaders/webgpu/atmosphere-optical-depth.mjs';

// Tools-only complete smooth-model consumer; NOT renderer/native enablement.
// The host must own a coherent version-3 model/table matching EVERY call's
// radius, shell thickness and scale height. No inline reference fallback exists.
const PREFIX = `fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {
  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
  if (blocked > 0.0) {
    return -1.0;
  }
`;
const ORIGINAL = PREFIX + `  let range = intersectGravityBodyShellRange(pos, sunDir, atmosphereRadius);
  if (range.y <= 0.0) {
    return 0.0;
  }
  let rayLen = max(range.y, 0.0);
  let stepLen = rayLen / 4.0;
  var od = 0.0;
  for (var i = 0; i < 4; i = i + 1) {
    let fi = (f32(i) + 0.5) / 4.0;
    let samplePos = pos + sunDir * rayLen * fi;
    od = od + atmosphereDensity(samplePos, scaleHeight) * stepLen;
  }
  return od;
}`;

function withoutComments(source) {
  let out = '', depth = 0, line = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i], next = source[i + 1];
    if (line) { if (c === '\n' || c === '\r') { line = false; out += c; } else out += ' '; }
    else if (depth) {
      if (c === '/' && next === '*') { depth++; i++; out += '  '; }
      else if (c === '*' && next === '/') { depth--; i++; out += '  '; }
      else out += c === '\n' || c === '\r' ? c : ' ';
    } else if (c === '/' && next === '/') { line = true; i++; out += '  '; }
    else if (c === '/' && next === '*') { depth = 1; i++; out += '  '; }
    else out += c;
  }
  if (depth) throw Error('Unclosed optical-depth source comment');
  return out;
}

function assertNoCapabilityCollision(source, consumer) {
  const masked = withoutComments(source), additions = withoutComments(consumer);
  const names = ['odModel', 'odTexture', ...Array.from(additions.matchAll(/\b(?:fn|struct|alias)\s+(\w+)/g), m => m[1])];
  for (const name of names) if (new RegExp(`\\b${name}\\b`).test(masked)) throw Error('Complete optical-depth identifier collision: ' + name);
  for (const match of masked.matchAll(/(?:@\w+\s*(?:\([^)]*\))?\s*)+var(?:<[^>]*>)?\s+\w+/g)) {
    const group = match[0].match(/@group\s*\(([^)]*)\)/), binding = match[0].match(/@binding\s*\(([^)]*)\)/);
    if (!group && !binding) continue;
    if (!group || !binding || !/^\s*\d+[ui]?\s*$/.test(group[1]) || !/^\s*\d+[ui]?\s*$/.test(binding[1])) {
      throw Error('Unresolved optical-depth resource binding');
    }
    if (parseInt(group[1], 10) === 0 && [22, 23].includes(parseInt(binding[1], 10))) throw Error('Complete optical-depth binding collision');
  }
}

/** Preserve the exact canonical terrain/body visibility prefix. Only the
 * remaining four-point smooth tail is replaced, using the shared complete
 * kernel verbatim. This intentionally changes smooth integration policy.
 */
export function applyCompleteOpticalDepthSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function') throw TypeError('Optical depth source and functionRange required');
  if (OPTICAL_DEPTH_MODEL_VERSION !== 3) throw Error('Complete optical-depth model revision must be 3');
  const consumer = createOpticalDepthConsumerWGSL({ group: 0, modelBinding: 23, textureBinding: 22 });
  assertNoCapabilityCollision(source, consumer);
  const range = functionRange(source, 'opticalDepthToSun');
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
    || range.start < 0 || range.end <= range.start || range.end > source.length
    || range.text !== source.slice(range.start, range.end)) throw Error('Canonical optical-depth function range drift');
  if (range.text.replace(/\r\n/g, '\n') !== ORIGINAL) throw Error('Canonical opticalDepthToSun source drift');
  const at = range.text.indexOf('  let range = intersectGravityBodyShellRange(');
  const newline = range.text.includes('\r\n') ? '\r\n' : '\n';
  const replacement = range.text.slice(0, at)
    + '  return odCompleteDepth(odModel, heightAboveGravityBody(pos), dot(up, sunDir));' + newline + '}';
  return source.slice(0, range.start) + replacement + source.slice(range.end) + '\n' + consumer;
}

/** First production-compile candidate: SpecularSolarLighting only. The host
 * QA owns additional sampled-texture/uniform bindings; no default ABI wiring.
 */
export function applyCompleteOpticalDepthGraph(graph, functionRange) {
  const file = 'specular-solar-lighting.wgsl';
  if (graph?.manifest?.entryPoint !== 'specularMain' || typeof graph?.files?.[file] !== 'string') {
    throw TypeError('SpecularSolarLighting graph required');
  }
  return { ...graph, files: { ...graph.files, [file]: applyCompleteOpticalDepthSource(graph.files[file], functionRange) } };
}
