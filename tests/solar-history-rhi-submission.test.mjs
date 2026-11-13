import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSolarHistorySubmission} from '../rhi/solar-history-submission.mjs';
import {encodeAtmosphereSolarHistory} from '../rhi/atmosphere-solar-history-dispatch.mjs';

const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
const start=source.indexOf('      createAtmosphereSolarHistoryPass(');
const end=source.indexOf('      uploadPrimaryMesh(',start);
const method=source.slice(start,end).trim().replace(/,$/,'');

test('managed preparation registers the actual prepared owner and owns its target provider',async()=>{
 const owner={},managed=new Set(),device={},sceneBuffers={};let created=0,captured;
 const window={EngineAtmosphereSolarHistory:{createSubmission(actual){assert.equal(actual,device);created++;return {};},
  createSceneContentFingerprint(actual,options){assert.equal(actual,sceneBuffers);captured=options;return {};}}};
 const targets={state:{generation:4,targetWidth:20,targetHeight:12}};
 const proPipelines={createAtmosphereSolarHistoryPass:async()=>owner};
 const sceneTextures={getResourceIdentity:()=>({generation:2})};
 const api=new Function('window','sceneBuffers','targets','device','proPipelines','managedSolarOwners','sceneTextures',
  `let solarSubmission=null;const disposed=false;return {${method}};`)(window,sceneBuffers,targets,device,proPipelines,managed,sceneTextures);
 assert.equal(await api.createAtmosphereSolarHistoryPass({trackSceneContent:true,manageSubmission:true}),owner);
 assert.equal(managed.has(owner),true);assert.equal(created,1);
 assert.deepEqual(captured.getTargetIdentity(),{generation:4,width:20,height:12});
 assert.deepEqual(captured.getTextureIdentity(),{generation:2});
 await api.createAtmosphereSolarHistoryPass({trackSceneContent:true,manageSubmission:true});assert.equal(created,1);
});

test('managed history uses canonical fallback while a submission waits or fails',()=>{
 const start=source.indexOf('        if(atmosphereSolarHistory&&managedSolarOwners');
 const end=source.indexOf('        if (primarySurfaces.length',start);
 const select=new Function('atmosphereSolarHistory','managedSolarOwners','solarSubmission',
  source.slice(start,end)+';return atmosphereSolarHistory;');
 const owner={},request={owner},managed=new Set([owner]);
 for(const status of [{waiting:true},{failed:true}])assert.equal(select(request,managed,{status:()=>status}),null);
 assert.equal(select(request,managed,{status:()=>({waiting:false,failed:false})}),request);
 assert.equal(select(request,new Set(),null),request);
});

test('managed lifecycle hooks straddle submit and retain borrowed resources through drain',()=>{
 const submit=source.indexOf('device.queue.submit([encoder.finish()])');
 const notify=source.indexOf('solarSubmission.submitted(encoder)',submit);
 assert.ok(submit>0&&notify>submit);
 assert.match(source.slice(submit,notify),/catch \(error\) \{ solarSubmission\?\.discard\(encoder\)/);
 const abortStart=source.indexOf('      abortFrame()'),disposeStart=source.indexOf('      dispose()',abortStart);
 const abort=source.slice(abortStart,disposeStart);
 assert.match(abort,/attempt\(\(\) => solarSubmission\?\.discard\(encoder\)\)/);
 const dispose=source.slice(disposeStart,source.indexOf('      getFrameGpuTimingStatus',disposeStart));
 assert.ok(dispose.indexOf('await device.queue.onSubmittedWorkDone()')<dispose.indexOf('await solarSubmission?.drain()'));
 assert.ok(dispose.indexOf('await solarSubmission?.drain()')<dispose.indexOf('await owner.dispose()'));
 assert.ok(dispose.indexOf('await owner.dispose()')<dispose.indexOf('await sceneBuffers.dispose()'));
});

test('managed dispatch preserves branded owner and routes through its matching submission',async()=>{
 const encoder={},calls=[],owner={encode(e,o){calls.push([e,o]);},afterSubmit:async()=>{},discard(){}};
 const submission=createSolarHistorySubmission({pushErrorScope(){},popErrorScope:async()=>null});
 submission.begin(owner,encoder);
 const request={owner,submission,fingerprint:new Uint8Array([1])};
 const context={encoder,sceneBindGroup:{},atmosphereBindGroup:{},targetWidth:2,targetHeight:3,
  viewWidth:2,viewHeight:3,viewOffsetX:0};
 assert.equal(encodeAtmosphereSolarHistory(request,context),true);
 assert.equal(request.owner,owner);assert.equal(calls.length,1);assert.equal(calls[0][0],encoder);
 await submission.submitted(encoder);
 submission.begin(owner,encoder);
 assert.throws(()=>encodeAtmosphereSolarHistory({...request,owner:{encode(){}}},context),/owner mismatch/);
 await submission.discard(encoder);
 const begin=source.indexOf('solarSubmission.begin(atmosphereSolarHistory.owner,encoder)');
 assert.ok(begin>0);assert.match(source.slice(begin,begin+220),/atmosphereSolarHistory.submission=solarSubmission/);
 assert.doesNotMatch(source.slice(begin,begin+220),/atmosphereSolarHistory.owner=/);
});

test('unavailable scene resources select canonical without packing or opening a scope',()=>{
 const start=source.indexOf('          if(atmosphereSolarHistory!==null){');
 const end=source.indexOf('          proDispatch.pointSkyIndirect',start);assert.ok(start>0&&end>start);
 const run=new Function('atmosphereSolarHistory','proPipelines','managedSolarOwners','solarSubmission',
  `const proDispatch={atmosphereSolarHistory:null},uniformData=new Float32Array(124),encoder={},retiringSolarOwners=new WeakSet();
   ${source.slice(start,end)}return proDispatch.atmosphereSolarHistory;`);
 let ready=false,packed=0,begun=0;
 const owner={isSceneContentReady:()=>ready,packFingerprint(){packed++;return new Uint8Array([3]);}};
 const request={owner,fingerprint:new Uint8Array([1])},managed=new Set([owner]);
 const submission={begin(){begun++;}},pipelines={ownsAtmosphereSolarHistory:o=>o===owner};
 assert.equal(run(request,pipelines,managed,submission),null);assert.equal(packed,0);assert.equal(begun,0);
 assert.throws(()=>run(request,{ownsAtmosphereSolarHistory:()=>false},managed,submission),/another renderer/);
 ready=true;const selected=run(request,pipelines,managed,submission);
 assert.equal(selected.owner,owner);assert.equal(selected.submission,submission);
 assert.equal(packed,1);assert.equal(begun,1);
});
