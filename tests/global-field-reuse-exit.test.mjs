// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { transformGlobalFieldReuseExit as transform, GLOBAL_FIELD_REUSE_MANIFEST, GLOBAL_FIELD_REUSE_EXIT_MANIFEST,
  GLOBAL_FIELD_REUSE_PARENT_ORIGINAL, GLOBAL_FIELD_REUSE_PARENT, GLOBAL_FIELD_REUSE_EXIT_CHECK } from '../tools/global-field-reuse-exit.mjs';

const loaded = await loadRayTransport('specular'), selector = loaded.window.EngineWgslModuleSelector;
const original = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, CURRENT_SPECULAR_PARAMS).files['specular-solar-lighting.wgsl'];
const changed = transform(original, selector);
const fn = (code, name) => selector.functionRange(code, name).text;
const names = code => [...selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);

test('entry-v0 historical: exact reversible two-function change preserves all other bytes and canonical call counts', () => {
  const restoredTrace = fn(changed, 'globalReliefTraceSample').replace(GLOBAL_FIELD_REUSE_PARENT, GLOBAL_FIELD_REUSE_PARENT_ORIGINAL);
  const restoredRoot = fn(changed, 'intersectGlobalReliefDistance').replace(GLOBAL_FIELD_REUSE_EXIT_CHECK, '');
  assert.equal(restoredTrace, fn(original, 'globalReliefTraceSample'));
  assert.equal(restoredRoot, fn(original, 'intersectGlobalReliefDistance'));
  let restored = changed;
  for (const name of ['globalReliefTraceSample', 'intersectGlobalReliefDistance']) restored = restored.replace(fn(changed, name), fn(original, name));
  assert.equal(restored, original);
  for (const n of names(original).filter(n => !['globalReliefTraceSample', 'intersectGlobalReliefDistance'].includes(n))) assert.equal(fn(changed, n), fn(original, n), n);
  for (const name of ['globalReliefField', 'pointFusionField', 'globalReliefSampleHeight', 'globalReliefTraceSample']) {
    assert.equal(changed.split(name + '(').length, original.split(name + '(').length, name);
  }
  assert.doesNotMatch(GLOBAL_FIELD_REUSE_EXIT_CHECK, /globalReliefField\(/);
});

test('entry-v0 historical: only post-coordinate spatial fallback is tagged; broad and ERP returns stay exact', () => {
  const old = fn(original, 'globalReliefTraceSample'), next = fn(changed, 'globalReliefTraceSample');
  const anchor = '    let frame = globalReliefPointFrameAt(d);';
  assert.equal(next.slice(0, next.indexOf(anchor)), old.slice(0, old.indexOf(anchor)));
  assert.equal((next.match(/select\(0\.0, -1\.0, qaReuseFullField\)/g) || []).length, 1);
  const erp = 'return vec4f(parentField, min(parentBound, localERP.x), min(distance, localERP.y), 1.0);';
  assert.equal(next.split(erp).length, 3);
  assert.ok(next.lastIndexOf(erp) < next.indexOf('let qaReuseFullField'));
  assert.match(fn(changed, 'intersectGlobalReliefDistance'), /if \(trace.w < 0.5\)/);
  assert.ok(fn(changed, 'intersectGlobalReliefDistance').indexOf(GLOBAL_FIELD_REUSE_EXIT_CHECK) > fn(changed, 'intersectGlobalReliefDistance').indexOf('if (abs(f) <= max(0.05'));
});

test('entry-v0 historical: CPU tag predicate rejects broad/ERP, zero/subnormal, boundary and unresolved coordinates', () => {
  // A scalar control model, not rounded-context or portable WGSL proof.
  const tag = ({coordinate = [-1, 2], height = 100, broad = false, erp = false} = {}) =>
    !broad && !erp && coordinate.every(v => Math.abs(v) <= 1e30)
    && coordinate.some(v => v < 0 || v > 512)
    && Math.abs(height) >= 2 ** -126 && Math.abs(height) <= 12000;
  assert.equal(tag(), true); assert.equal(tag({coordinate:[513, 2], height:-100}), true);
  for (const options of [{broad:true},{erp:true},{coordinate:[0,512]},{coordinate:[NaN,2]},
    {coordinate:[Infinity,2]},{coordinate:[-1e31,2]}, ...[0,-0,2**-149,NaN,Infinity,12001].map(height=>({height}))]) assert.equal(tag(options),false);
  assert.equal(tag({height:2**-126}),true); assert.equal(tag({height:12000}),true);
  for (const text of ['all(abs(coordinate) <= vec2f(1e30))', 'any(coordinate < vec2f(0.0))',
    'any(coordinate > qaReuseLast)', 'abs(qaReuseParentHeight) >= bitcast<f32>(0x00800000u)',
    'abs(qaReuseParentHeight) <= 12000.0']) assert.ok(GLOBAL_FIELD_REUSE_PARENT.includes(text));
});

test('entry-v0 historical: CPU ball test uses full bound and strict maximum-interval tolerance', () => {
  const rejects = (f, globalL, rdLen, t, exit, w = -1) => w < -0.5
    && f > globalL * rdLen * (exit-t) * 1.00001 + Math.max(0.05,Math.max(Math.abs(t),Math.abs(exit))*1e-6);
  const boundary = 2 * 10 * 1.00001 + 0.05;
  assert.equal(rejects(boundary,2,1,0,10),false);
  assert.equal(rejects(boundary+0.001,2,1,0,10),true);
  assert.equal(rejects(15,2,1,0,10),false); // Parent L=1 would incorrectly admit.
  assert.equal(rejects(15,1,1,0,10),true);
  assert.equal(rejects(100,2,1,0,10,0),false);
  assert.equal(rejects(100,2,1,0,10,1),false);
  const farExit = 1e6, farBoundary = 2 * 1e6 * 1.00001 + 1;
  assert.equal(rejects(farBoundary,2,1,0,farExit),false);
  assert.match(GLOBAL_FIELD_REUSE_EXIT_CHECK, /globalRelief\[6\] \* rdLen \* \(tExit - t\) \* 1\.00001/);
  assert.match(GLOBAL_FIELD_REUSE_EXIT_CHECK, /max\(0\.05, max\(abs\(t\), abs\(tExit\)\) \* 1\.0e-6\)/);
});

test('entry-v0 historical: no resources/private state/budget change; source and selector drift fail closed', () => {
  const attrs = s => selector.maskStageComments(s).match(/@(?:group|binding|compute|workgroup_size)\b[^\n]*/g);
  assert.deepEqual(attrs(changed), attrs(original));
  assert.doesNotMatch(GLOBAL_FIELD_REUSE_PARENT + GLOBAL_FIELD_REUSE_EXIT_CHECK, /var<private>|@binding|@group|stepLimit\s*=/);
  for (const s of [original+' ',original+'\nconst qaReuseFullField = true;', original.replace('singlePointReliefSource:v3-parent1-no-camera','unsupported')]) assert.throws(()=>transform(s,selector));
  assert.throws(()=>transform(original,{}));
  assert.throws(()=>transform(original,{functionRange:()=>({start:0,end:1,text:'bad'})}));
  assert.equal(GLOBAL_FIELD_REUSE_MANIFEST.qaOnly,true);
  assert.equal(GLOBAL_FIELD_REUSE_EXIT_MANIFEST, GLOBAL_FIELD_REUSE_MANIFEST);
  for (const k of ['roundedContextEquivalenceProven','portableWgslCertificate','canRejectRay','performanceAccepted','qualityAccepted','ordinaryAccepted']) assert.equal(GLOBAL_FIELD_REUSE_MANIFEST[k],false);
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe'].find(existsSync);
test('entry-v0 historical: existing Naga validates current-Solar field reuse without GPU execution', {skip:!validator||!existsSync(validator)},()=>{
  const run=spawnSync(validator,[],{input:changed,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(run.error); assert.equal(run.status,0,run.stdout+run.stderr);
});
