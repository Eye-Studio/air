import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assertPointPairReliefPacket } from '../engine/terrain/relief-source-capability.mjs';
import { validateRocketViewSweep } from './rocket-rhi-view-evidence.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');

/** Adds actual field/source admission to the shared full-frame view checks. */
function validateCapture({fixture,settings,prepared,packet,owner,report,images,uiLightingProfile},candidate,uiLighting=false) {
  assert.notEqual(settings.ordinarySourceMigration,true,'Migration needs its own before/after publication acceptance');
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
