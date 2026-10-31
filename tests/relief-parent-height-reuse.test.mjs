import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyBlendERPDirectionalSource } from '../tools/candidates/blend-erp-directional.mjs';
import { RELIEF_PARENT_HEIGHT_REUSE_REVISION, applyReliefParentHeightReuseSource,
  applyReliefParentHeightReuseGraph } from '../tools/candidates/relief-parent-height-reuse.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, reliefDirectionalBounds: true };
const graph = manifest.buildSpecularTransportWGSL(ray, params);
const source = graph.files['specular-expand.wgsl'];
const candidate = applyReliefParentHeightReuseGraph(graph, range);
const output = candidate.files['specular-expand.wgsl'];

test('only TraceSample changes plus two helpers; scalar field/solver/normal and all unrelated bytes exact', () => {
  assert.equal(RELIEF_PARENT_HEIGHT_REUSE_REVISION, 'same-position-parent-height-v1');
  assert.equal(candidate.manifest, graph.manifest);
  for (const [file, text] of Object.entries(graph.files)) if (file !== 'specular-expand.wgsl') assert.equal(candidate.files[file], text);
  const lastHelper = range(output, 'reliefParentHeightLocalTrace');
  const originalStart = lastHelper.end + 2;
  assert.equal(output.slice(originalStart).replace(range(output, 'globalReliefTraceSample').text,
    range(source, 'globalReliefTraceSample').text), source);
  for (const name of ['globalReliefField', 'globalReliefPointLocalTrace', 'intersectGlobalReliefDistance',
    'globalReliefNormal', 'intersectGlobalRelief', 'globalReliefSampleHeight']) {
    assert.equal(range(output, name).text, range(source, name).text);
  }
});

test('paired field and local helper project exactly to original math; both local calls use same-pos parent', () => {
  let field = range(output, 'reliefParentHeightField').text
    .replace('fn reliefParentHeightField(pos: vec3f) -> vec2f', 'fn globalReliefField(pos: vec3f) -> f32')
    .replace('  let parentHeight = globalReliefSampleHeight(ll.x, ll.y);\n  var height = parentHeight;', '  var height = globalReliefSampleHeight(ll.x, ll.y);')
    .replace('  if (globalRelief[0] >= 3.0) {', '  if (globalRelief[0] >= 3.0) {\n    let parentHeight = height;')
    .replace('return vec2f(globalReliefRadialAltitude(pos) - height, parentHeight);', 'return globalReliefRadialAltitude(pos) - height;');
  assert.equal(field, range(source, 'globalReliefField').text);
  const local = range(output, 'reliefParentHeightLocalTrace').text
    .replace('fn reliefParentHeightLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32, parentHeight: f32)',
      'fn globalReliefPointLocalTrace(d: u32, pos: vec3f, rd: vec3f, safeDistance: f32)')
    .replace('    let ll = globalReliefLatLon(globalReliefDirection(pos));',
      '    let ll = globalReliefLatLon(globalReliefDirection(pos));\n    let parentHeight = globalReliefSampleHeight(ll.x, ll.y);');
  assert.equal(local, range(source, 'globalReliefPointLocalTrace').text);
  const trace = range(output, 'globalReliefTraceSample').text;
  assert.equal((trace.match(/reliefParentHeightField\(pos\)/g) || []).length, 2);
  assert.equal((trace.match(/reliefParentHeightLocalTrace\(/g) || []).length, 2);
  assert.equal((trace.match(/fieldAndParent.y\)/g) || []).length, 2);
  assert.doesNotMatch(range(output, 'reliefParentHeightLocalTrace').text, /globalReliefSampleHeight\(/);
  assert.match(trace, /min\(cameraDistance, abs\(field\) \/ rate \* length\(rd\)\), fieldAndParent.y/);
});

test('strict directional pins reject canonical/unexpected variants, drift, duplicates, collisions and reapplication', () => {
  for (const name of ['globalReliefField', 'globalReliefPointLocalTrace', 'globalReliefTraceSample',
    'globalReliefSampleHeight', 'globalReliefDirection', 'globalReliefLatLon', 'globalReliefRadialAltitude',
    'globalReliefHeaderOk', 'intersectGlobalReliefDistance']) {
    const old = range(source, name).text;
    assert.throws(() => applyReliefParentHeightReuseSource(source.replace(old, old.replace('{', '{\n// drift')), range), /policy drift/);
  }
  assert.throws(() => applyReliefParentHeightReuseSource(output, range), /Unmodified/);
  assert.throws(() => applyReliefParentHeightReuseSource(source + '\n' + range(source, 'globalReliefField').text, range));
  assert.throws(() => applyReliefParentHeightReuseSource(source + '\nfn reliefParentHeightCollision() {}', range), /Unmodified/);
  assert.throws(() => applyReliefParentHeightReuseSource(source, () => ({ start: -1, end: 0, text: '' })), /range drift/);
  const old = manifest.buildSpecularTransportWGSL(ray, { ...params, reliefDirectionalBounds: false }).files['specular-expand.wgsl'];
  assert.throws(() => applyReliefParentHeightReuseSource(old, range), /policy drift/);
  for (const bad of [null, {}, { ...graph, manifest: { entryPoint: 'glassMain' } }]) {
    assert.throws(() => applyReliefParentHeightReuseGraph(bad, range), /SpecularExpand/);
  }
  const module = readFileSync(new URL('../tools/candidates/relief-parent-height-reuse.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(module, /\bimport\s|\brequire\(|\bprocess\b|\bBuffer\b/);
});

test('old scalar capture source can compose published blend bounds before reuse while retaining replay pins', () => {
  const original = manifest.buildSpecularTransportWGSL(ray, { ...params, reliefDirectionalBounds: false }).files['specular-expand.wgsl'];
  const published = applyBlendERPDirectionalSource(original, range);
  const changed = applyReliefParentHeightReuseSource(published, range);
  for (const name of ['globalReliefField', 'intersectGlobalReliefDistance']) {
    assert.equal(range(changed, name).text, range(original, name).text);
  }
  assert.equal(range(changed, 'reliefParentHeightLocalTrace').text, range(output, 'reliefParentHeightLocalTrace').text);
});

const fallback = fileURLToPath(new URL('../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallback) ? fallback : null);
test('actual Naga validates published dry/wet clear/cloud Expand profiles', { skip: !validator }, () => {
  for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
    const g = manifest.buildSpecularTransportWGSL(ray, { ...params, primaryWater, cloudTransport });
    const input = applyReliefParentHeightReuseGraph(g, range).files['specular-expand.wgsl'];
    const result = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
