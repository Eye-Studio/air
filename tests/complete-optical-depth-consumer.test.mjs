import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createOpticalDepthConsumerWGSL, OPTICAL_DEPTH_MODEL_VERSION } from '../shaders/webgpu/atmosphere-optical-depth.mjs';
import { applyCompleteOpticalDepthSource, applyCompleteOpticalDepthGraph } from '../tools/candidates/complete-optical-depth-consumer.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange, file = 'specular-solar-lighting.wgsl';
const profiles = [false, true].flatMap(primaryWater => [false, true].map(cloudTransport => ({
  maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater, cloudTransport, reliefDirectionalBounds: false,
})));
const graph = manifest.buildSpecularTransportWGSL(ray, profiles[0]), source = graph.files[file];
const consumer = createOpticalDepthConsumerWGSL({ group: 0, modelBinding: 23, textureBinding: 22 });
const prefix = `fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {
  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
  if (blocked > 0.0) {
    return -1.0;
  }
`;

test('canonical visibility prefix remains byte-exact and single-query, followed only by complete lookup; shared module appended verbatim', () => {
  const output = applyCompleteOpticalDepthSource(source, range);
  const before = range(source, 'opticalDepthToSun'), after = range(output, 'opticalDepthToSun');
  assert.ok(before.text.startsWith(prefix));
  assert.equal(after.text, prefix + '  return odCompleteDepth(odModel, heightAboveGravityBody(pos), dot(up, sunDir));\n}');
  assert.equal(output.slice(0, after.start), source.slice(0, before.start));
  assert.equal(output.slice(after.end), source.slice(before.end) + '\n' + consumer);
  assert.equal((after.text.match(/intersectGravityBody\(/g) || []).length, 1);
  assert.doesNotMatch(after.text, /intersectGravityBodyShellRange|atmosphereDensity|\bfor\b|\bloop\b|\bwhile\b/);
  for (const match of source.matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g)) {
    if (match[1] !== 'opticalDepthToSun') assert.equal(range(output, match[1]).text, range(source, match[1]).text, match[1]);
  }
  assert.equal(OPTICAL_DEPTH_MODEL_VERSION, 3);
  const code = consumer.replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(code, /\b(?:for|loop|while)\b|\bexp\s*\(|intersectGravity|referenceDepth|odExteriorIntegral/);
  assert.equal((code.match(/textureLoad\(/g) || []).length, 4);
  assert.match(output, /@group\(0\) @binding\(23\) var<uniform> odModel: OpticalDepthModel/);
  assert.match(output, /@group\(0\) @binding\(22\) var odTexture: texture_2d<f32>/);
});

test('Solar-only graph transform preserves original manifest, every other stage and all input ownership across four profiles', () => {
  for (const params of profiles) {
    const graph = manifest.buildSpecularTransportWGSL(ray, params), before = JSON.stringify(graph);
    const frozen = Object.freeze({ ...graph, files: Object.freeze({ ...graph.files }) });
    const output = applyCompleteOpticalDepthGraph(frozen, range);
    assert.notEqual(output, frozen); assert.notEqual(output.files, frozen.files); assert.equal(output.manifest, frozen.manifest);
    assert.deepEqual(Object.keys(output.files), Object.keys(graph.files));
    for (const name of Object.keys(graph.files)) {
      if (name === file) assert.equal(output.files[name], applyCompleteOpticalDepthSource(graph.files[name], range));
      else assert.equal(output.files[name], graph.files[name]);
    }
    assert.equal(JSON.stringify(graph), before);
    assert.equal(range(output.files[file], 'integrateAtmosphereSegment').text, range(graph.files[file], 'integrateAtmosphereSegment').text,
      'all twelve view samples and their equations remain untouched');
  }
});

test('full canonical function pin rejects prefix and smooth-tail drift, missing/duplicate definitions and repeated application', () => {
  const original = range(source, 'opticalDepthToSun').text;
  for (const [from, to] of [['pos + up * SURFACE_RAY_BIAS', 'pos'], ['return -1.0;', 'return 0.0;'],
    ['range.y <= 0.0', 'range.y < 0.0'], ['rayLen / 4.0', 'rayLen / 8.0'], ['var i = 0; i < 4', 'var i = 0; i < 3'],
    ['atmosphereDensity(samplePos, scaleHeight)', 'atmosphereDensity(pos, scaleHeight)']]) {
    assert.ok(original.includes(from));
    assert.throws(() => applyCompleteOpticalDepthSource(source.replace(original, original.replace(from, to)), range), /source drift/);
  }
  assert.throws(() => applyCompleteOpticalDepthSource(source.replace(original, ''), range), /Expected one/);
  assert.throws(() => applyCompleteOpticalDepthSource(source + '\n' + original, range), /Expected one/);
  assert.throws(() => applyCompleteOpticalDepthSource(applyCompleteOpticalDepthSource(source, range), range), /collision/);
});

test('binding and namespace capabilities fail closed, including reverse attributes and unresolved constant bindings', () => {
  for (const suffix of [
    '\n@group(0) @binding(22) var existingTexture: texture_2d<f32>;',
    '\n@binding(23u) /* nested /* comment */ */ @group(0u) var<uniform> existingModel: vec4f;',
    '\nconst SLOT=22; @group(0) @binding(SLOT) var existing: texture_2d<f32>;',
    '\nstruct OpticalDepthModel { params:vec4f }', '\nvar<private> odModel:f32;',
    '\nfn odCompleteDepth()->f32{return 0.0;}',
  ]) assert.throws(() => applyCompleteOpticalDepthSource(source + suffix, range), /collision|Unresolved/);
  const harmless = source + '\n/* odModel @group(0) /* nested */ @binding(22) */\n// odCompleteDepth\n';
  assert.ok(applyCompleteOpticalDepthSource(harmless, range).endsWith(consumer));
  assert.throws(() => applyCompleteOpticalDepthSource(source + '\n/* unfinished', range), /Unclosed/);
});

test('invalid ranges/arguments reject; CRLF preserves the raw visibility prefix', () => {
  const real = range(source, 'opticalDepthToSun');
  for (const invalid of [null, { ...real, start: -1 }, { ...real, end: Infinity }, { ...real, text: real.text + ' ' }]) {
    assert.throws(() => applyCompleteOpticalDepthSource(source, () => invalid), /range drift/);
  }
  assert.throws(() => applyCompleteOpticalDepthSource(source), /functionRange/);
  for (const wrong of [null, {}, { ...graph, manifest: { entryPoint: 'glassMain' } }]) {
    assert.throws(() => applyCompleteOpticalDepthGraph(wrong, range), /SpecularSolarLighting/);
  }
  const crlf = source.replace(/\n/g, '\r\n'), output = applyCompleteOpticalDepthSource(crlf, range);
  assert.equal(range(output, 'opticalDepthToSun').text,
    prefix.replace(/\n/g, '\r\n') + '  return odCompleteDepth(odModel, heightAboveGravityBody(pos), dot(up, sunDir));\r\n}');
});

test('model revision mismatch rejects before attempting to emit a consumer', async () => {
  const code = readFileSync(new URL('../tools/candidates/complete-optical-depth-consumer.mjs', import.meta.url), 'utf8');
  const dependency = 'data:text/javascript,' + encodeURIComponent('export const OPTICAL_DEPTH_MODEL_VERSION=4; export function createOpticalDepthConsumerWGSL(){throw Error("must not emit");}');
  const isolated = code.replace("'../../shaders/webgpu/atmosphere-optical-depth.mjs'", JSON.stringify(dependency));
  const bad = await import('data:text/javascript,' + encodeURIComponent(isolated));
  assert.throws(() => bad.applyCompleteOpticalDepthSource(source, range), /model revision must be 3/);
});

const fallback = fileURLToPath(new URL('../../../native/target/debug/wgsl-validate.exe', new URL('../', import.meta.url)));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga compiles four wet/cloud Solar modules plus four atmosphere source modules with shared complete consumer', { skip: !validator }, () => {
  for (const params of profiles) {
    const graph = manifest.buildSpecularTransportWGSL(ray, params);
    const inputs = [applyCompleteOpticalDepthGraph(graph, range).files[file],
      applyCompleteOpticalDepthSource(manifest.buildRayPassWGSL(ray, 'atmosphere', params), range)];
    for (const input of inputs) {
      const validation = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(validation.error); assert.equal(validation.status, 0, validation.stdout + validation.stderr);
    }
  }
});
