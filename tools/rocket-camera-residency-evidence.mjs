import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assertPointPairReliefPacket } from '../engine/terrain/relief-source-capability.mjs';
import { validateRocketViewSweep } from './rocket-rhi-view-evidence.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');

/** Adds actual field/source admission to the shared full-frame view checks. */
function validateCapture({fixture,settings,prepared,packet,owner,report,images,uiLightingProfile},candidate,uiLighting=false,migration=false,bootstrap=false,specularQueries=false,retainedPair=false) {
  assert.notEqual(settings.nearGroundCamera,true,'Near-ground camera requires separate workload acceptance');
  if(retainedPair)assert.equal(settings.specularRetainedPair,true,'Explicit retained pair required');
  else assert.notEqual(settings.specularRetainedPair,true,'Retained pair requires separate acceptance');
  if(specularQueries){assert.equal(settings.specularLocalShadowQueries,true);assert.equal(settings.diagnosticOnly,true);}
  else assert.notEqual(settings.specularLocalShadowQueries,true,'Specular query diagnostic needs separate acceptance');
  assert.notEqual(settings.singlePreview,true,'Preview-only capture cannot qualify canonical frames');
  if(bootstrap)assert.equal(settings.pairBootstrap,true,'Explicit pair bootstrap required');
  else assert.notEqual(settings.pairBootstrap,true,'Progressive bootstrap needs its own preview and packet acceptance');
  if(migration)assert.equal(settings.ordinarySourceMigration,true,'Explicit source migration required');
  else assert.notEqual(settings.ordinarySourceMigration,true,'Migration needs its own before/after publication acceptance');
  if(uiLighting){
    assert.equal(settings.authoredUiLightingSubset,true,'Explicit UI lighting diagnostic required');
    assert.deepEqual(uiLightingProfile.settings,{enableShadows:1,shadowMethod:3,enableSmartReflections:1,autoExposure:true});
    assert.deepEqual(uiLightingProfile.sources.map(row=>row.path),['index.html','engine/settings-registry.js']);
    for(const row of uiLightingProfile.sources)assert.match(row.sha256,/^[a-f0-9]{64}$/);
    for(const [key,value]of Object.entries(uiLightingProfile.settings))assert.equal(settings.frame[key],value,key);
  }else assert.notEqual(settings.authoredUiLightingSubset,true,'UI lighting diagnostic is not the ordinary control');
  assert.equal(owner.passed,true); assert.equal(owner.code,0);
  assert.equal(owner.deadlineExpired,false);
  assert.equal(settings.cameraResidency,true);
  assert.equal(settings.localShadowQueries,candidate,'Explicit query variant required');
  for (const key of ['primaryParent','primaryPaired','primaryTail','traceCounters'])
    assert.notEqual(settings[key],true,'Ordinary dual-point attribution excludes candidates');
  const camera = fixture.cameraResidency;
  assert.equal(fixture.realdata.reliefVersion,4);
  assert.equal(camera.interest.target,'surface');
  assert.ok(Number.isFinite(camera.metresPerPixel) && camera.metresPerPixel > 0);
  assert.equal(camera.status.cameraPointActive,true);
  assert.equal(camera.status.error,null);
  assert.equal(camera.status.loadingKey,null);
  assert.equal(camera.status.readyKey,null);
  assert.equal(camera.status.residentKey,camera.status.desiredKey);
  assert.ok(camera.status.residentKey.startsWith('actor|terrain/16/'));
  const cameraKey = camera.status.residentKey.slice('actor|'.length);
  assert.notEqual(cameraKey,camera.actorKey,'Distinct real camera demand');
  assert.equal(prepared.core.state,'ready');
  assert.equal(prepared.reflection.base,'ready');
  assert.equal(prepared.reliefSource.current,'point-pair-v3-v4');
  assert.equal(prepared.reliefSource.error,null);
  assert.equal(prepared.reliefSource.waitingFor,null);
  // An explicitly constructed bank has no migration request. Do not label
  // this initial-bank capture as a tested asynchronous browser publication.
  const initialBank = prepared.reliefSource.state === 'unrequested';
  if (initialBank) assert.equal(prepared.reliefSource.requested,null);
  else {
    assert.equal(prepared.reliefSource.state,'ready');
    assert.equal(prepared.reliefSource.requested,'point-pair-v3-v4');
  }
  const shape = assertPointPairReliefPacket(packet);
  assert.equal(shape.version,4); assert.equal(shape.pointCount,2);
  const inputs = [
    {key:camera.actorKey,requests:fixture.realdata.requests,pathKey:'url',offset:shape.descriptorOffset},
    {key:cameraKey,requests:camera.requests,pathKey:'path',offset:shape.cameraDescriptorOffset},
  ];
  for (const input of inputs) {
    const address = '/world-data/terrain-detail/copernicus-point-v1/regions/' + input.key.slice('terrain/'.length);
    const binary = input.requests.filter(row => row[input.pathKey] === address+'.bin');
    const metadata = input.requests.filter(row => row[input.pathKey] === address+'.json');
    assert.equal(binary.length,1); assert.equal(binary[0].status,200);
    assert.ok(metadata.some(row => row.status === 200),'Ready metadata response required');
    const d = input.offset, count = packet[d+11]*packet[d+15];
    const bytes = new Uint8Array(packet.buffer,packet.byteOffset+(d+40)*4,count*4);
    assert.equal(binary[0].bytes,bytes.length);
    assert.equal(binary[0].sha256,sha(bytes),'Actual source bytes must be the uploaded point window');
  }
  const views = validateRocketViewSweep(report,images,settings);
  return {actorKey:camera.actorKey,cameraKey,shape,views,candidate,...(uiLighting?{authoredUiLightingSubset:true}:{}),admission:initialBank?'initial-bank-unrequested':'committed-request',
    limits:'Actual CPU camera residency and frozen production-RHI v4 at authored resolution; not a user browser capture or 3FPS acceptance.'};
}

export function validateRocketCameraResidency(input) { return validateCapture(input,false); }
export function validateRocketCameraQueryCandidate(input) { return validateCapture(input,true); }
export function validateRocketUiLightingCapture(input) { return validateCapture(input,false,true); }
export function validateRocketSpecularShadowQueryCapture(input) {
  return {...validateCapture(input,false,true,false,false,true),specularLocalShadowQueries:true,
    limits:'Actual candidate RHI idle three-view result only; active emitter, browser FPS and promotion gates remain open.'};
}
export function validateRocketRetainedPairInitialCapture(input){
  assert.equal(input.prepared.retainedOwner,'reference');assert.equal(input.prepared.specularLocalShadowQueries,false);
  if(input.settings.specularShadowBatch===true)assert.equal(input.prepared.specularShadowBatch,false);
  return{...validateCapture(input,false,true,false,false,true,true),initialOwner:'reference',specularRetainedPair:true};
}

/** Separate admission: never qualify a static initial pair as a migration. */
export function validateRocketSourceMigrationCapture(input) {
  const value=validateCapture(input,false,true,true),m=input.migration;
  assert.equal(m.initial.source.current,'single-point-v3');
  assert.equal(m.initial.core.state,'ready');assert.equal(m.initial.reflection.base,'ready');
  assert.equal(m.committed.source.current,'point-pair-v3-v4');
  assert.equal(m.committed.source.requested,'point-pair-v3-v4');
  assert.equal(m.committed.source.state,'ready');
  assert.deepEqual(m.committed.source,input.prepared.reliefSource);
  assert.ok(Number.isFinite(m.elapsedMs)&&m.elapsedMs>0);
  assert.ok(Array.isArray(m.frames)&&m.frames.length>0&&m.frames.length<=10000);
  assert.equal(input.actorPacket[0],3);assert.equal(input.packet[0],4);
  assert.equal(input.actorPointFrame.length,32);
  let previous=0;
  for(const frame of m.frames){
    assert.ok(Number.isFinite(frame.elapsedMs)&&frame.elapsedMs>=previous);previous=frame.elapsedMs;
    assert.ok(Number.isFinite(frame.wallMs)&&frame.wallMs>=0);
    assert.equal(frame.source.current,'single-point-v3','Old source remains active until atomic commit');
    assert.equal(frame.source.requested,'point-pair-v3-v4');assert.equal(frame.source.error,null);
    assert.ok(Array.isArray(frame.gpu)&&frame.gpu.length>0);
    for(const sample of frame.gpu){
      assert.ok(Number.isFinite(sample.gpuFrameMs)&&sample.gpuFrameMs>=0);
      assert.equal(sample.gpuPassTruncated,false);
      for(const pass of ['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport','pro-atmosphere','pro-output','post-pass-0','beginRenderPass'])
        assert.ok(Number.isFinite(sample.gpuPassMs[pass])&&sample.gpuPassMs[pass]>=0,pass);
    }
  }
  return{...value,sourceMigration:true,transitionFrames:m.frames.length,elapsedMs:m.elapsedMs,
    limits:'Actual async RHI publication over frozen authored data and paced serial-fenced frames; not browser RAF, streaming or FPS acceptance.'};
}

export function validateRocketPairBootstrapCapture(input) {
  const value=validateCapture(input,false,true,false,true),b=input.bootstrap;
  assert.equal(b.initial.core.state,'preview');
  assert.equal(b.initial.source.current,'point-pair-v3-v4');
  assert.equal(input.actorPacket[0],3);assert.equal(input.actorPointFrame.length,32);
  assert.equal(input.packet[0],4);assert.equal(input.bootstrapPointFrame.length,64);
  assert.deepEqual(b.afterCommit,b.beforeCommit,'Packet commit must not change shader source demand');
  assert.ok(Number.isFinite(b.firstVisibleMs)&&b.firstVisibleMs>0);
  assert.ok(Number.isFinite(b.firstCoreReadyMs)&&b.firstCoreReadyMs>b.firstVisibleMs);
  assert.ok(Number.isFinite(b.fullyReadyMs)&&b.fullyReadyMs>=b.firstCoreReadyMs);
  assert.equal(b.final.core.state,'ready');assert.equal(b.final.reflection.base,'ready');
  assert.ok(Array.isArray(b.frames)&&b.frames.length>0&&b.frames.length<=12000);
  for(const status of [b.initial.source,b.beforeCommit,b.afterCommit,b.final.source,...b.frames.map(f=>f.source)]){
    assert.equal(status.current,'point-pair-v3-v4');assert.equal(status.requested,null);
    assert.equal(status.state,'unrequested');assert.equal(status.error,null);
  }
  for(const frame of b.frames){
    assert.ok(Number.isFinite(frame.elapsedMs)&&frame.elapsedMs>=b.firstVisibleMs);
    assert.ok(Number.isFinite(frame.wallMs)&&frame.wallMs>=0);
    assert.equal(frame.core.error,null);assert.ok(Array.isArray(frame.gpu)&&frame.gpu.length>0);
    for(const sample of frame.gpu){
      assert.ok(Number.isFinite(sample.gpuFrameMs)&&sample.gpuFrameMs>=0);assert.equal(sample.gpuPassTruncated,false);
      for(const id of ['pro-trace','pro-output','beginRenderPass'])assert.ok(Number.isFinite(sample.gpuPassMs[id])&&sample.gpuPassMs[id]>=0,id);
    }
  }
  return{...value,pairBootstrap:true,firstVisibleMs:b.firstVisibleMs,firstCoreReadyMs:b.firstCoreReadyMs,fullyReadyMs:b.fullyReadyMs,
    limits:'Actual progressive pair-capable startup, actor32word then pair64word; not ordinary browser, controlled cold-cache or FPS acceptance.'};
}
