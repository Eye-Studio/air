import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { loadRocketEvidence } from './helpers/rocket-evidence-cas.mjs';
import { buildParentLocalTrace } from '../shaders/webgpu/parent-local-trace.mjs';
import { buildCachedParentLocalTrace as build } from '../shaders/webgpu/parent-local-cached-grid.mjs';
import { buildParentLocalGridCache } from '../engine/world/parent-local-grid-cache.mjs';

const e = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/', import.meta.url), []);
const canonical = e.blob(e.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString();
const window = {};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), { window });
const range = window.EngineWgslModuleSelector.functionRange;
const { ray, manifest } = await loadRayTransport('direct');

test('only the grid function and two new declarations differ from authenticated parent/actor source', () => {
  const raw = ray.createGlobalReliefWGSL();
  const runtime = manifest.buildRayPassWGSL(manifest.createRuntimeRaySourceProvider(ray), 'atmosphere', {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
    cloudTransport: false, lineLighting: true, reliefSourceCapability: 'point-pair-v3-v4',
  });
  for (const source of [raw, canonical, runtime]) for (const actorPlateau of [false, true]) {
    const original = buildParentLocalTrace(source, range, { actorPlateau });
    const result = build(source, range, { actorPlateau });
    const old = range(original, 'parentLocalGrid'), grid = range(result, 'parentLocalGrid');
    const restored = (result.slice(0, grid.start) + old.text + result.slice(grid.end))
      .replace('@group(2) @binding(0) var qaRootParentCoarseCache:texture_2d<f32>;\n', '')
      .replace('@group(2) @binding(1) var qaRootParentFineCache:texture_2d<f32>;\n', '');
    assert.equal(restored, original);
    for (const fn of ['globalReliefField', 'intersectGlobalReliefDistance', 'globalReliefTraceSample',
      'parentLocalTrace', 'parentLocalAxis']) assert.equal(range(result, fn).text, range(original, fn).text);
    assert.doesNotMatch(grid.text, /\bfor\b|\bloop\b|globalReliefPointVector|globalReliefReadElev/);
    for (const name of ['qaRootParentCoarseCache', 'qaRootParentFineCache'])
      assert.equal((grid.text.match(new RegExp(`textureLoad\\(${name},`, 'g')) || []).length, 2);
    const added = [...result.matchAll(/@group\(2\)\s*@binding\((\d)\)/g)].map(m => m[1]);
    assert.deepEqual(added, ['0', '1']);
  }
});

test('canonical/options/ranges, reapplication, duplicate and namespace/binding collisions reject', () => {
  for (const options of [null, [], { actorPlateau: 0 }, { actorPlateau: 'false' }, { extra: true }])
    assert.throws(() => build(canonical, range, options));
  const original = range(canonical, 'globalReliefField').text;
  assert.throws(() => build(canonical.replace(original, original.replace('{', '{ /* drift */')), range), /policy drift/);
  assert.throws(() => build(canonical + '\n' + original, range), /range drift/);
  assert.throws(() => build(canonical, () => null), /range drift/);
  const forged = (s, n) => n === 'parentLocalGrid' ? { ...range(s, n), end: range(s, n).end + 1 } : range(s, n);
  assert.throws(() => build(canonical, forged), /grid range drift/);
  assert.throws(() => build(build(canonical, range), range), /Fresh/);
  for (const suffix of ['\nvar<private> qaRootParentFineCache:u32;', '\nvar<private> qaRootParentCoarseCache:u32;',
    '\n@group(2) @binding(0) var other:texture_2d<f32>;', '\n@group( 2 ) @binding(9) var other:texture_2d<f32>;'])
    assert.throws(() => build(canonical + suffix, range), /collision/);
});

// CPU admission mirror, not a WGSL execution or texture-bit qualification.
function admissible(record) {
  return record.slice(0, 4).every(v => Number.isFinite(v) && Math.abs(v) <= 24000)
    && record.slice(4, 6).every(v => Number.isFinite(v) && Math.abs(v) <= 12000)
    && record[0] <= record[1] && record[2] <= record[3] && record[4] <= record[5]
    && record[6] === 1 && Object.is(record[7], 0);
}
test('record order and validity checks preserve wide signed F32 gradients without clamping', () => {
  const cache = buildParentLocalGridCache({ data: Float32Array.from({ length: 16 }, (_, i) => i % 2 ? -12000 : 12000),
    width: 4, height: 4, maxBytes: 96 });
  const record = cache.read(0, 0);
  assert.equal(admissible(record), true);
  assert.deepEqual(record, [-24000, 24000, 0, 0, -12000, 12000, 1, 0]);
  for (const [at, value] of [[0, -Infinity], [0, -24001], [1, NaN], [0, 24000.5], [2, 1],
    [4, -12001], [5, 12001], [4, 12000.5], [6, 0], [7, 1], [7, -0]]) {
    const bad = [...record]; bad[at] = value;
    assert.equal(admissible(bad), false);
  }
  const grid = range(build(canonical, range), 'parentLocalGrid').text;
  for (const text of ['abs(a)<=vec4f(24000.0)', 'abs(b.xy)<=vec2f(12000.0)',
    'a.x<=a.y && a.z<=a.w && b.x<=b.y', 'b.z==1.0 && bitcast<u32>(b.w)==0u',
    'return ParentLocalBounds(a.xy,a.zw,b.xy,true)']) assert.ok(grid.includes(text));
});

test('dimension/range admission distinguishes coarse width602 from fine using offset', () => {
  const grid = range(build(canonical, range), 'parentLocalGrid').text;
  for (const text of ['offset==16 && f32(width)==globalRelief[2]', 'width==602 && offset>16',
    'f32(offset)==globalRelief[9]', 'vec2u(u32(records.x)*2u,u32(records.y))',
    'vec2u(1198u,599u)', 'any(first<vec2i(0)) || any(first>=records)', 'any(first>=vec2i(599))'])
    assert.ok(grid.includes(text), text);
  assert.ok(grid.indexOf('any(first>=records)') < grid.indexOf('let pixel='));
  assert.ok(grid.indexOf('textureDimensions(qaRootParentFineCache') < grid.indexOf('textureLoad(qaRootParentFineCache'));
});

test('optional coordinator-only Naga validation', t => {
  if (process.env.AIR_PARENT_LOCAL_CACHE_NAGA !== '1') { t.skip('Compiler execution is coordinator-owned'); return; }
  assert.ok(process.env.AIR_WGSL_VALIDATOR);
  for (const actorPlateau of [false, true]) {
    const output = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: build(canonical, range, { actorPlateau }),
      encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.ifError(output.error); assert.equal(output.status, 0, output.stdout + output.stderr);
  }
});
