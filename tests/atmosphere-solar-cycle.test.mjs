import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createAtmosphereSolarCycleWGSL as create} from '../shaders/webgpu/atmosphere-solar-cycle.mjs';

test('pure bookkeeping source has no resources, history, query or transmission accumulation',()=>{
  const a=create();assert.equal(a,create());
  assert.doesNotMatch(a,/@group|@binding|@compute|texture|opticalDepth|transmission|random|reproject/);
  assert.match(a,/struct SolarCycleState \{ sum:vec3f, mask:u32/);
  assert.match(a,/state.sum\/f32\(count\)/);assert.match(a,/state.mask==4095u/);
  assert.doesNotMatch(a,/scatter\s*\*\s*12|clamp\(|phase\s*%/);
});
test('reset precedes all validation and invalid prior state clears without ingesting sample',()=>{
  const s=create(),reset=s.indexOf('if(reset){state=empty;}'),prior=s.indexOf('state.mask&0xfffff000u');
  const sample=s.indexOf('if(phase>=12u');
  assert.ok(reset<prior&&prior<sample);
  assert.match(s.slice(prior,sample),/state.mask==0u&&any\(state.sum!=vec3f\(0.0\)\)/);
  assert.match(s.slice(prior,sample),/return atmosphereSolarCycleResult\(empty,false\)/);
});
test('phase, validity, sign, duplicate and overflow guards preserve declared rejection semantics',()=>{
  const s=create(),shift=s.indexOf('let bit=1u<<phase;');
  assert.ok(s.indexOf('phase>=12u')<shift);
  assert.match(s,/!estimate.phaseValid\|\|!atmosphereSolarCycleFinite\(estimate.value.scatter\)/);
  assert.match(s,/any\(estimate.value.scatter<vec3f\(0.0\)\)/);
  assert.match(s,/if\(\(state.mask&bit\)!=0u\)\{return atmosphereSolarCycleResult\(state,false\);\}/);
  const add=s.indexOf('let sum=state.sum+estimate.value.scatter;');
  assert.match(s.slice(add),/!atmosphereSolarCycleFinite\(sum\)/);
  assert.match(s.slice(add),/return atmosphereSolarCycleResult\(empty,false\)/);
  assert.match(s,/SolarCycleState\(sum,state.mask\|bit\),true/);
});
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('optional coordinator Naga compilation with estimate and storage entry',{skip:!existsSync(validator)},()=>{
  const source=`struct AtmosphereTransport {scatter:vec3f,transmission:vec3f,}
struct AtmosphereSolarEstimate {value:AtmosphereTransport,phaseValid:bool,}
${create()}
struct CycleInput {previous:SolarCycleState,scatter:vec3f,phaseValid:u32,phase:u32,reset:u32,}
@group(0) @binding(0) var<storage,read> inputs:array<CycleInput>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4u>;
@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) gid:vec3u){
 let input=inputs[gid.x];
 let estimate=AtmosphereSolarEstimate(AtmosphereTransport(input.scatter,vec3f(1.0)),input.phaseValid!=0u);
 let result=accumulateAtmosphereSolarStratum(input.previous,estimate,input.phase,input.reset!=0u);
 outputs[gid.x*3u]=vec4u(bitcast<vec3u>(result.state.sum),result.state.mask);
 outputs[gid.x*3u+1u]=vec4u(bitcast<vec3u>(result.mean),select(0u,1u,result.accepted));
 outputs[gid.x*3u+2u]=vec4u(select(0u,1u,result.complete),0u,0u,0u);
}`;
  const r=spawnSync(validator,[],{input:source,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});
