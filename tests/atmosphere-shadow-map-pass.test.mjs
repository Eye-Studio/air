import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createAtmosphereShadowMapPass as create} from '../rhi/atmosphere-shadow-map-pass.mjs';
import {buildAtmosphereShadowMapFixture} from '../tools/helpers/atmosphere-shadow-map-fixture.mjs';
import {disabledSunShadowReceiver} from '../engine/render/static-sun-shadow-receiver.mjs';
const context={window:{}};vm.runInNewContext(readFileSync('shaders/webgpu/wgsl-module-selector.js','utf8'),context);
const fixture=await buildAtmosphereShadowMapFixture({runtimeInputs:true});
async function setup(){
  const destroyed=[],writes=[],passes=[];let fence=Promise.resolve();
  const resource=d=>({...d,mapState:'unmapped',destroy(){destroyed.push(this);},createView(){return{};}});
  const device={limits:{maxComputeWorkgroupsPerDimension:65535},queue:{writeBuffer(b,o,data){writes.push(data.slice());},onSubmittedWorkDone:()=>fence},
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createBindGroup:d=>d,
    createShaderModule:d=>({...d,getCompilationInfo:async()=>({messages:[]})}),createComputePipelineAsync:async d=>d,
    createTexture:resource,createBuffer:resource};
  const owner=await create(device,{source:fixture.stageSource,entrySource:fixture.entrySource,entryPoint:fixture.entryPoint,
    selector:context.window.EngineWgslModuleSelector,sceneLayout:{},atmosphereLayout:{},maxViews:2});
  const encoder={beginComputePass(){const calls=[];passes.push(calls);return Object.fromEntries(['setPipeline','setBindGroup','dispatchWorkgroups','end'].map(k=>[k,(...args)=>calls.push([k,...args])]));}};
  return{owner,encoder,destroyed,writes,passes,setFence:p=>{fence=p;}};
}
const options=()=>({sceneBindGroup:{},atmosphereBindGroup:{},receiver:disabledSunShadowReceiver(),dispatch:[1,1,1]});
test('owner reserves each view, snapshots uniforms and requires encoder retirement',async()=>{
  const f=await setup(),input=options();
  assert.throws(()=>f.owner.encode(f.encoder,input),/frame/);
  f.owner.beginFrame();f.owner.encode(f.encoder,input);input.receiver.fill(7);
  assert.equal(f.writes[0][32],0);
  assert.throws(()=>f.owner.beginFrame(),/Submit/);await assert.rejects(f.owner.dispose(),/Submit/);
  assert.throws(()=>f.owner.discard({}),/mismatch/);
  f.owner.encode(f.encoder,options());assert.throws(()=>f.owner.encode(f.encoder,options()),/budget/);
  assert.ok(f.passes.every(c=>c.at(-1)[0]==='end'));
  await f.owner.afterSubmit(f.encoder);await f.owner.dispose();assert.equal(f.destroyed.length,3);
});
test('invalid inputs reserve no GPU work; refused fence retains owned resources',async()=>{
  const f=await setup();f.owner.beginFrame();
  const input=options();input.receiver[32]=1;assert.throws(()=>f.owner.encode(f.encoder,input),/view required/);
  assert.equal(f.writes.length,0);
  f.owner.encode(f.encoder,options());
  const refused=Promise.reject(Error('refused'));refused.catch(()=>{});f.setFence(refused);
  await assert.rejects(f.owner.afterSubmit(f.encoder),/refused/);
  await assert.rejects(f.owner.dispose(),/refused/);assert.equal(f.destroyed.length,0);
  f.setFence(Promise.resolve());await f.owner.dispose();assert.equal(f.destroyed.length,2);
});
