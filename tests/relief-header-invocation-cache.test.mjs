import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {withReliefHeaderInvocationCache as build} from '../shaders/webgpu/relief-header-invocation-cache.mjs';
const h=await loadRayTransport('direct'),s=h.window.EngineWgslModuleSelector;
const source=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'atmosphere',{
  maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false});
test('per-invocation validation cache preserves every query and payload validation',()=>{
  const code=build(source,s);
  for(const name of ['globalReliefHeaderOk','intersectGlobalReliefDistance','globalReliefField','opticalDepthToSun','integrateAtmosphereSegment'])
    assert.equal(s.functionRange(code,name).text,s.functionRange(source,name).text);
  assert.match(code,/var<private> airReliefHeaderInvocationState:u32/);
  assert.doesNotMatch(code,/var<workgroup> airReliefHeaderInvocationState/);
  const wrapper=s.functionRange(code,'globalReliefEnabled').text;
  assert.equal((wrapper.match(/globalReliefHeaderOk\(/g)||[]).length,1);
  assert.match(wrapper,/select\(1u, 2u, globalReliefHeaderOk\(\)\)/);
  assert.match(wrapper,/return airReliefHeaderInvocationState == 2u/);
});
test('mutable storage, duplicate state and wrapper drift reject',()=>{
  assert.throws(()=>build(source.replace('var<storage, read> globalRelief','var<storage, read_write> globalRelief'),s));
  assert.throws(()=>build(build(source,s),s));
  assert.throws(()=>build(source.replace('return globalReliefHeaderOk();','return true;'),s));
});
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('actual selected atmosphere closure validates cache storage semantics',{skip:!existsSync(validator)},()=>{
  const r=spawnSync(validator,[],{input:s.selectStageModuleSource(build(source,s),'atmosphereMain'),encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});
