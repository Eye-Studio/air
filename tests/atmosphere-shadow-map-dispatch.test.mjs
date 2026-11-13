import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {encodeAtmosphereShadowMap as encode} from '../rhi/atmosphere-shadow-map-dispatch.mjs';

test('replacement uses existing groups and synchronous owner, null retains canonical',()=>{
  const context={encoder:{},sceneBindGroup:{},atmosphereBindGroup:{},groupsX:7,groupsY:9},calls=[];
  assert.equal(encode(null,context),false);
  assert.equal(encode({owner:{encode:(e,o)=>{calls.push([e,o]);}}},context),true);
  assert.equal(calls[0][0],context.encoder);assert.equal(calls[0][1].atmosphereBindGroup,context.atmosphereBindGroup);
  assert.deepEqual(calls[0][1].dispatch,[7,9,1]);
  assert.throws(()=>encode({},context),/Prepared/);
  assert.throws(()=>encode({owner:{encode:()=>Promise.resolve()}},context),/synchronous/);
});
test('actual frame graph replaces atmosphere once, retains output and refuses incompatible graphs',()=>{
  const source=readFileSync('rhi/webgpu-frame-targets.js','utf8');
  const start=source.indexOf("          if(passId==='atmosphere'&&proPassOptions.atmosphereShadowMap){");
  const end=source.indexOf("          if (passId === 'atmosphere' && aerialComparison",start);
  assert.ok(start>0&&end>start);
  const run=new Function('proPassOptions','proPipelines','aerialComparison','window','requestLog',`
    const encoder={},sceneBindGroup={},plan={atmosphereInput:'litColor'},wgX=4,wgY=3;
    const proBufferBindGroups={atmosphereDirect:{kind:'direct'}};
    let canonical=0,output=0;
    for(const passId of ['atmosphere','output']){${source.slice(start,end)}
      if(passId==='atmosphere')canonical++;else output++;
    }return{canonical,output};`);
  const calls=[],request={owner:{encode:(e,o)=>{calls.push(o);}}},window={EngineAtmosphereShadowMap:{encode}};
  const admitted={ownsAtmosphereShadowMap:o=>o===request.owner};
  assert.deepEqual(run({atmosphereShadowMap:request},admitted,null,window,calls),{canonical:0,output:1});
  assert.equal(calls.length,1);assert.equal(calls[0].atmosphereBindGroup.kind,'direct');
  const override={kind:'override'};
  run({atmosphereShadowMap:request,outputBindGroup:override},admitted,null,window,calls);
  assert.equal(calls.at(-1).atmosphereBindGroup,override);
  assert.deepEqual(run({}, {},null,window,calls),{canonical:1,output:1});
  assert.throws(()=>run({atmosphereShadowMap:request},{},null,window,calls),/another renderer/);
  assert.throws(()=>run({atmosphereShadowMap:request},{...admitted,cooperativeAtmosphere:true},null,window,calls),/cannot mix/);
  assert.throws(()=>run({atmosphereShadowMap:request},{...admitted,getAerialFieldRuntime:()=>({})},null,window,calls),/cannot mix/);
});
test('prepared owner is tied to its exact source bank',async()=>{
  const source=readFileSync('rhi/webgpu-pro-pipelines.js','utf8');
  const start=source.indexOf('      async createAtmosphereShadowMapPass() {');
  const end=source.indexOf('      prepareSkyIndirect(',start);
  const method=source.slice(start,end).trim().replace(/,$/,'');
  const build=new Function('state','window',`
    let activeBank=state.bank;
    const worldGeometry=true,primaryWater=false,cooperativeAtmosphere=false;
    const requireBankOpen=()=>{},compilerAdmission={enqueue:work=>work()},reportStage=(n,work)=>work();
    const device={},sceneBindGroupLayout={},layoutForPass=()=>({}),mappedAtmosphereOwners=new WeakSet();
    return {api:{${method}},owns:o=>mappedAtmosphereOwners.has(o),switchBank:()=>{activeBank={};}};`);
  const calls=[],bank={cloudTransport:false,pipelines:{atmosphere:{}},atmosphereShadowSource:'current-code'};
  const f=build({bank},{EngineWgslModuleSelector:{},EngineAtmosphereShadowMap:{create:async(d,o)=>{
    calls.push(o);return{encode(){calls.push('encoded');},dispose:async()=>{}};}}});
  const owner=await f.api.createAtmosphereShadowMapPass();assert.equal(calls[0].source,'current-code');
  assert.equal(f.owns(owner),true);assert.equal(f.owns({}),false);
  owner.encode({},{});f.switchBank();assert.throws(()=>owner.encode({},{}),/bank changed/);
});
