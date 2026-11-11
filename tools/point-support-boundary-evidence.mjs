import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {pointSupportBoundaryFixture,checkPointSupportBoundary} from './point-support-boundary-fixture.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

export function verifyPointSupportBoundary(read,{field,canonicalSource,selectorSource}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,4);
  assert.equal(report.sourceSha256,sha(canonicalSource));assert.equal(report.fieldSourceSha256,sha(field));
  const fixture=pointSupportBoundaryFixture(field);
  assert.equal(report.fieldBindingSha256,sha(fixture.field));assert.equal(report.fieldBindingBytes,fixture.field.length);
  assert.deepEqual(json('probe/contexts.json'),fixture.contexts);assert.deepEqual(json('probe/cases.json'),fixture.cases);
  assert.ok(read('probe/input.bin').equals(fixture.input));assert.ok(read('probe/negative.bin').equals(fixture.negative));
  const context={window:{}};vm.runInNewContext(selectorSource,context);
  const fn=context.window.EngineWgslModuleSelector.functionRange(canonicalSource,'pointHeightSample').text;
  const structure=canonicalSource.match(/struct PointHeightFrame \{[\s\S]*?\n\}/)?.[0];assert.ok(structure);
  assert.equal(read('probe/sampler.wgsl').toString(),fn);
  const code=`${structure}\n${fn}
struct Case { frame:PointHeightFrame,coordinate:vec4f,offset:vec4u, }
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@group(0) @binding(18) var<storage,read> globalRelief:array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${fixture.cases.length}u){return;}let c=cases[gid.x];
  outputs[gid.x]=vec4f(c.coordinate.xy,pointHeightSample(c.offset.x,c.frame,c.coordinate.xy));
}`;
  assert.equal(read('probe/shader.wgsl').toString(),code);
  assert.ok(!json('probe/diagnostics.json').some(m=>m.type==='error'));
  assert.ok(Number.isFinite(report.prepareMs)&&report.prepareMs>=0);
  const counts=checkPointSupportBoundary(fixture,read('probe/actual.bin'));assert.deepEqual(report.counts,counts);
  return{...counts,resourcesDestroyed:4,scope:'Actual sampler-boundary coverage only; no coordinate projection, complete field/ray, frame performance or application activation'};
}
