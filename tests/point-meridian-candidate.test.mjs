// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { pointMeridianCandidateSource as transform, pointMeridianCandidateCapture,
  POINT_MERIDIAN_HELPERS, POINT_MERIDIAN_MANIFEST } from '../tools/point-meridian-candidate.mjs';

const loaded = await loadRayTransport('specular');
const selector = loaded.window.EngineWgslModuleSelector;
const source = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, CURRENT_SPECULAR_PARAMS)
  .files['specular-solar-lighting.wgsl'];
const changed = transform(source, selector);
const fn = (text, name) => selector.functionRange(text, name).text;
const names = text => [...selector.maskStageComments(text).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
const rootName = 'intersectGlobalReliefDistance';
const inserted = '  let qaMeridianExcluded = qaMeridianPointExcluded(ro, rd, tEnter, tExit);\n';

test('entry-v0 historical: current source pin and exact reversibility preserve every original function except root', () => {
  assert.equal(createHash('sha256').update(source).digest('hex'), '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd');
  for (const name of names(source).filter(n => n !== rootName)) assert.equal(fn(changed, name), fn(source, name), name);
  let reversed = fn(changed, rootName);
  assert.equal(reversed.split(inserted).length, 2);
  reversed = reversed.replace(inserted, '');
  for (const parameter of ['t', 'tNext']) {
    const before = `qaMeridianTrace(ro + rd * ${parameter}, rd, tangentSpeed, qaMeridianExcluded)`;
    assert.equal(reversed.split(before).length, 2);
    reversed = reversed.replace(before, `globalReliefTraceSample(ro + rd * ${parameter}, rd, tangentSpeed)`);
  }
  assert.equal(reversed, fn(source, rootName));
  const originalRoot = selector.functionRange(source, rootName);
  const expected = source.slice(0, originalRoot.start) + fn(changed, rootName)
    + source.slice(originalRoot.end) + POINT_MERIDIAN_HELPERS;
  assert.equal(changed, expected);
});

test('entry-v0 historical: wrapper calls canonical trace once and conditionally changes only the spatial cap', () => {
  const wrapper = fn(changed, 'qaMeridianTrace');
  assert.equal(wrapper, `fn qaMeridianTrace(pos: vec3f, rd: vec3f, tangentSpeed: f32, pointExcluded: bool) -> vec4f {
  var trace = globalReliefTraceSample(pos, rd, tangentSpeed);
  if (pointExcluded && trace.w < 0.5) { trace.z = 1e30; }
  return trace;
}`);
  assert.equal((wrapper.match(/globalReliefTraceSample\(/g) || []).length, 1);
  assert.doesNotMatch(POINT_MERIDIAN_HELPERS, /\b(?:globalReliefSampleHeight|globalReliefField|pointFusionField|globalReliefRadialAltitude)\s*\(/);
  assert.equal(fn(changed, 'pointFusionLocalTrace'), fn(source, 'pointFusionLocalTrace'));
  // Canonical local cells reject a coordinate west of their clamped lower edge.
  assert.match(fn(changed, 'pointFusionLocalTrace'), /coordinate - lower <= vec2f\(0\.125\)/);
});

test('entry-v0 historical: preflight uses actual root interval with bounded endpoints and no scheduling or budget changes', () => {
  const root = fn(changed, rootName), preflight = fn(changed, 'qaMeridianPointExcluded');
  assert.ok(root.indexOf(inserted) > root.indexOf('if (!(rdLen > 1.0e-12))'));
  assert.ok(root.indexOf(inserted) < root.indexOf('var trace = qaMeridianTrace'));
  assert.match(root, /qaMeridianPointExcluded\(ro, rd, tEnter, tExit\)/);
  for (const anchor of ['begin >= 0.0 && end >= begin && end <= 1e8',
    'abs(ro) <= vec3f(1e8)', 'abs(anchor) <= vec3f(1e8)', 'abs(R) <= 1e8',
    'hLower >= 1.0', 'xUpper <= -1.0', 'ratioLower > -0.001953125',
    'ratioUpper < 0.0', 'endpoint < 2u', 'select(begin, end, endpoint == 1u)',
    '6.4e-5 * (xM0 + xM1 * t)', '6.4e-5 * (hM0 + hM1 * t)',
    '4096.0 * 1.1641532182693481e-10', 'if (!(coordinateUpper < 0.0)) { return false; }']) {
    assert.ok(preflight.includes(anchor), anchor);
  }
  assert.doesNotMatch(POINT_MERIDIAN_HELPERS, /@(?:group|binding|compute)|var<private>|workgroupBarrier|storageBarrier|GLOBAL_RELIEF_MAX_STEPS/);
  const resources = text => selector.maskStageComments(text).match(/@(?:group|binding|compute|workgroup_size)\b[^\n]*/g);
  assert.deepEqual(resources(changed), resources(source));
});

test('entry-v0 historical: mutated source, namespaces, selectors and non-pinned captures fail closed; policy stays unadmitted', () => {
  for (const mutated of [source + ' ', source.replace('tExit = min(maxT, shell.y)', 'tExit = maxT'),
    source + '\nconst qaMeridianTrace = 0u;', source.replace('singlePointReliefSource:v3-parent1-no-camera', 'unsupported')]) {
    assert.throws(() => transform(mutated, selector));
  }
  assert.throws(() => transform(source, {}));
  assert.throws(() => transform(source, { functionRange: () => ({ start: 0, end: 1, text: 'bad' }) }), /range/);
  assert.throws(() => pointMeridianCandidateCapture(Buffer.from('not a pinned capture'), selector));
  assert.equal(POINT_MERIDIAN_MANIFEST.qaOnly, true);
  assert.equal(POINT_MERIDIAN_MANIFEST.allowance, 6.4e-5);
  assert.match(POINT_MERIDIAN_MANIFEST.sourcePolicy, /not a proved compiler bound/);
  for (const key of ['canRejectRay', 'portableWgslCertificate', 'performanceAccepted', 'qualityAccepted', 'ordinaryAccepted']) assert.equal(POINT_MERIDIAN_MANIFEST[key], false);
  assert.ok(Object.isFrozen(POINT_MERIDIAN_MANIFEST));
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe'].find(existsSync);
test('entry-v0 historical: existing Naga validates current Solar candidate without a GPU', { skip: !validator || !existsSync(validator) }, () => {
  const run = spawnSync(validator, [], { input: changed, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(run.error); assert.equal(run.status, 0, run.stdout + run.stderr);
});
