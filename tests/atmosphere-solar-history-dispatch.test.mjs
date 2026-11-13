import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {encodeAtmosphereSolarHistory as encode,packSolarHistoryFingerprint as pack} from '../rhi/atmosphere-solar-history-dispatch.mjs';

test('identity snapshots every packed uniform byte including tick and coverage',()=>{
  const scene=new Uint8Array([1,2]),uniforms=new Float32Array(124),first=pack(scene,uniforms);
  for(const word of [0,72,107,123]) {
    uniforms[word]=1;assert.notDeepEqual(pack(scene,uniforms),first);uniforms[word]=0;
  }
  scene[0]=3;assert.notDeepEqual(pack(scene,uniforms),first);
  assert.equal(first[8],1);
  assert.throws(()=>pack([],uniforms),/identity/);
  assert.throws(()=>pack(scene,[]),/identity/);
});

test('dispatch borrows selected groups, requires mono target, and forbids async encode',()=>{
  const calls=[],owner={encode:(e,o)=>{calls.push([e,o]);return {phase:0};}};
  const context={encoder:{},sceneBindGroup:{},atmosphereBindGroup:{},targetWidth:9,targetHeight:5,
    viewWidth:9,viewHeight:5,viewOffsetX:0},fingerprint=new Uint8Array([1]);
  assert.equal(encode(null,context),false);assert.equal(encode({owner,fingerprint},context),true);
  assert.equal(calls[0][0],context.encoder);assert.equal(calls[0][1].fingerprint,fingerprint);
  assert.equal(calls[0][1].atmosphereBindGroup,context.atmosphereBindGroup);
  assert.throws(()=>encode({owner},{...context,viewWidth:8}),/full-target mono/);
  assert.throws(()=>encode({owner:{encode:()=>Promise.resolve()}},context),/synchronous/);
});

test('actual framegraph replaces one atmosphere pass, preserves output and rejects conflicts',()=>{
  const source=readFileSync('rhi/webgpu-frame-targets.js','utf8');
  const start=source.indexOf("          if(passId==='atmosphere'&&proPassOptions.atmosphereSolarHistory){");
  const end=source.indexOf("          if(passId==='atmosphere'&&proPassOptions.atmosphereShadowMap){",start);
  assert.ok(start>0&&end>start);
  const run=new Function('proPassOptions','proPipelines','window',`
    const encoder={},sceneBindGroup={},plan={atmosphereInput:'litColor'},targetWidth=9,targetHeight=5,
      viewWidth=9,viewHeight=5,viewOffsetX=0,aerialComparison=null;
    const proBufferBindGroups={atmosphereDirect:{kind:'direct'}};let canonical=0,output=0;
    for(const passId of ['atmosphere','output']){${source.slice(start,end)}
      if(passId==='atmosphere')canonical++;else output++;
    }return{canonical,output};`);
  const calls=[],request={owner:{encode:(e,o)=>{calls.push(o);}}};
  const window={EngineAtmosphereSolarHistory:{encode}},pipelines={ownsAtmosphereSolarHistory:o=>o===request.owner};
  assert.deepEqual(run({atmosphereSolarHistory:request},pipelines,window),{canonical:0,output:1});
  assert.equal(calls[0].atmosphereBindGroup.kind,'direct');
  const override={};run({atmosphereSolarHistory:request,outputBindGroup:override},pipelines,window);
  assert.equal(calls.at(-1).atmosphereBindGroup,override);
  assert.deepEqual(run({}, {},window),{canonical:1,output:1});
  assert.throws(()=>run({atmosphereSolarHistory:request},{},window),/another renderer/);
  assert.throws(()=>run({atmosphereSolarHistory:request,atmosphereShadowMap:{}},pipelines,window),/cannot mix/);
  assert.throws(()=>run({atmosphereSolarHistory:request},{...pipelines,cooperativeAtmosphere:true},window),/cannot mix/);
});

test('owner stays bound to its renderer source bank',async()=>{
  const source=readFileSync('rhi/webgpu-pro-pipelines.js','utf8');
  const start=source.indexOf('      async createAtmosphereSolarHistoryPass(');
  const end=source.indexOf('      async createAtmosphereShadowMapPass(',start);
  const method=source.slice(start,end).trim().replace(/,$/,'');
  const build=new Function('bank','window',`
    let activeBank=bank;const worldGeometry=true,primaryWater=false,cooperativeAtmosphere=false,dryWaterSource=bank.dryWaterSource===true;
    const requireBankOpen=()=>{},compilerAdmission={enqueue:work=>work()},reportStage=(n,work)=>work(),
      device={},sceneBindGroupLayout={},layoutForPass=()=>({}),solarAtmosphereOwners=new WeakSet();
    return {api:{${method}},owns:o=>solarAtmosphereOwners.has(o),switchBank:()=>{activeBank={};}};`);
  const calls=[],bank={cloudTransport:false,pipelines:{atmosphere:{}},atmosphereShadowSource:'source'};
  const api={create:async(d,o)=>{calls.push(o);return {encode(){calls.push('encoded');},dispose:async()=>{}};},
    packFingerprint:(scene,uniforms)=>({scene,uniforms}),createUniformProjection:stages=>{
      calls.push(stages);return {wordCount:124,words:[0,107],pack:u=>new Uint32Array([new Uint32Array(u.buffer)[0],new Uint32Array(u.buffer)[107]])};
    }};
  const f=build(bank,{EngineWgslModuleSelector:{},EngineAtmosphereSolarHistory:api});
  const owner=await f.api.createAtmosphereSolarHistoryPass({width:9,height:5});
  assert.equal(calls[0].width,9);assert.equal(calls[0].source,'source');assert.equal(f.owns(owner),true);
  owner.encode({},{});f.switchBank();assert.throws(()=>owner.encode({},{}),/bank changed/);
  assert.throws(()=>owner.packFingerprint(new Uint8Array([1]),new Float32Array(124)),/bank changed/);
  const projectedBank={...bank,dryWaterSource:true,primaryHistorySource:'trace-source',pipelines:{trace:{},atmosphere:{}}};
  const projected=build(projectedBank,{EngineWgslModuleSelector:{},EngineAtmosphereSolarHistory:api});
  const p=await projected.api.createAtmosphereSolarHistoryPass({width:9,height:5,projectUniforms:true});
  assert.deepEqual(p.uniformProjection.words,[0,107]);
  const raw=new Float32Array(124);raw[123]=99;
  assert.deepEqual([...p.packFingerprint(new Uint8Array([1]),raw).uniforms],[0,0]);
  const stages=calls.find(Array.isArray);assert.deepEqual(stages.map(s=>s.roots),[['traceMain'],['atmosphereMain']]);
  const unready=build({...projectedBank,pipelines:{atmosphere:{}}},{EngineAtmosphereSolarHistory:api});
  await assert.rejects(unready.api.createAtmosphereSolarHistoryPass({projectUniforms:true}),/ready dry primary/);
  const tracked=build(projectedBank,{EngineWgslModuleSelector:{},EngineAtmosphereSolarHistory:api});
  let ready=true;
  const t=await tracked.api.createAtmosphereSolarHistoryPass({projectUniforms:true,sceneContent:{pack:key=>{
    if(!ready)throw Error('content unavailable');return new Uint8Array([7,...key]);
  }}});
  assert.equal(t.tracksSceneContent,true);assert.throws(()=>{t.tracksSceneContent=false;},TypeError);
  assert.deepEqual([...t.packFingerprint(new Uint8Array([1]),raw).scene],[7,1]);
  ready=false;assert.throws(()=>t.packFingerprint(new Uint8Array([1]),raw),/content unavailable/);
  tracked.switchBank();assert.throws(()=>t.packFingerprint(new Uint8Array([1]),raw),/bank changed/);
  const missingPrimary=build({...bank},{EngineAtmosphereSolarHistory:api});
  await assert.rejects(missingPrimary.api.createAtmosphereSolarHistoryPass({sceneContent:{pack:k=>k}}),/ready canonical primary/);
  for(const field of ['primaryHistorySource','trace']){
    const stableBank={...projectedBank,pipelines:{...projectedBank.pipelines}};
    const stable=build(stableBank,{EngineWgslModuleSelector:{},EngineAtmosphereSolarHistory:api});
    const prepared=await stable.api.createAtmosphereSolarHistoryPass({sceneContent:{pack:k=>k}});
    if(field==='trace')stableBank.pipelines.trace={};else stableBank.primaryHistorySource+=' changed';
    assert.throws(()=>prepared.packFingerprint(new Uint8Array([1]),raw),/primary source changed/);
    assert.throws(()=>prepared.encode({},{}),/primary source changed/);
  }
});

test('actual dry scene admission rejects wet or malformed uploads before mutation',()=>{
  const source=readFileSync('rhi/webgpu.js','utf8');
  const start=source.indexOf('        if(dryWaterSource&&scene.waterBodies');
  const end=source.indexOf('        if(localEmitterDemand)',start);
  assert.ok(start>0&&end>start);
  const run=new Function('dryWaterSource','scene',source.slice(start,end));
  for(const waterBodies of [undefined,null,[]])assert.doesNotThrow(()=>run(true,{waterBodies}));
  for(const waterBodies of [[{}],{},'water',new Float32Array(0)])assert.throws(()=>run(true,{waterBodies}),/disabled scene water/);
  assert.doesNotThrow(()=>run(false,{waterBodies:[{}]}));
});
