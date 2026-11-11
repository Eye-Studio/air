import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {validateRocketViewSweep} from './rocket-rhi-view-evidence.mjs';

export function validateNearGroundCamera(fixture,settings){
  assert.equal(settings.nearGroundCamera,true);
  assert.equal(settings.diagnosticOnly,true);
  assert.equal(settings.authoredUiLightingSubset,true);
  assert.equal(settings.cameraResidency,true);
  assert.equal(settings.frame.shadowMethod,3);
  assert.equal(settings.frame.autoExposure,true);
  const n=fixture.nearGroundCamera;
  assert.equal(n.clearance,1.7);
  assert.ok(Math.abs(Math.hypot(...fixture.cameraWorld.map((v,i)=>v-n.surfaceWorld[i]))-n.clearance)<1e-7);
  assert.ok(Math.hypot(...fixture.cameraWorld.map((v,i)=>v-n.originalCameraWorld[i]))>60);
  for(const [i,key]of ['x','y','z'].entries()){
    assert.equal(settings.view.camPos[key],fixture.camera[i]);
    assert.equal(settings.view.camPos[key],fixture.cameraWorld[i]-fixture.origin[i]);
  }
  assert.equal(settings.view.cameraHeight,fixture.cameraHeight);
  assert.equal(fixture.realdata.reliefVersion,4);
  assert.equal(fixture.cameraResidency.status.cameraPointActive,true);
  assert.equal(fixture.cameraResidency.status.error,null);
  assert.equal(fixture.cameraResidency.status.residentKey,fixture.cameraResidency.status.desiredKey);
  return {clearance:n.clearance,cameraHeight:fixture.cameraHeight,cameraKey:fixture.cameraResidency.status.residentKey};
}

export async function readNearGroundEvidence(directory){
  const root=resolve(directory),json=async p=>JSON.parse(await readFile(resolve(root,p),'utf8'));
  const [owner,fixture,settings,report]=await Promise.all(['owner.json','probe/fixture.json',
    'probe/input-settings.json','probe/view-sweep.json'].map(json));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.notEqual(settings.sunElevationSweep,true,'Solar sweep needs separate attribution');
  const camera=validateNearGroundCamera(fixture,settings),images={};
  for(const s of report.states)images[s.image.name]=await readFile(resolve(root,'probe',s.image.name+'.rgba'));
  const result=validateRocketViewSweep(report,images,settings);
  return {camera,...result,limits:result.limits+' Near-ground authored camera; no astronaut or browser FPS qualification.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,3);
  console.log(JSON.stringify(await readNearGroundEvidence(process.argv[2]),null,2));
}
