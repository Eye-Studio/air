import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';
import {createTerrainProjectedError} from '../engine/world/terrain-projected-error.mjs';
import {captureTerrainViewPreparation} from '../engine/render/terrain-view-preparation.mjs';

const view={cameraPosition:[0,0,0],forward:[0,0,1],right:[1,0,0],up:[0,1,0],
  width:800,height:600,fov:60,pixels:.25,minimumMeters:.05,maximumMeters:1};
const frame={anchor:[0,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]]};
test('guarded outside geometry coarsens, visible and straddling retain projected policy',()=>{
  const metric=createTerrainViewError(view),projected=createTerrainProjectedError(view);
  for(const triangle of [ [[0,0,1000],[1,0,1000],[0,1,1000]],
    [[0,0,2],[1,0,2],[0,1,2]], [[0,0,100],[-1000,0,100],[0,1,100]],
    [[0,0,-.5],[1,0,-.5],[0,1,-.5]] ])
    assert.equal(metric({triangle,frame}),projected({triangle,frame}));
  assert.equal(metric({triangle:[[0,0,-10],[1,0,-10],[0,1,-10]],frame}),1);
  assert.equal(metric({triangle:[[1000,0,100],[1001,0,100],[1000,1,100]],frame}),1);
});
test('view identity is captured, source pin accepts only exact composed policy',()=>{
  const mutable=structuredClone(view),metric=createTerrainViewError(mutable),key=metric.viewKey;
  mutable.cameraPosition[0]=20;assert.equal(metric.viewKey,key);
  const result={status:'sampled-local-target-met',tile:{},errorPolicy:'triangle-local',errorPolicyKey:key,
    referenceOnly:true,runtimeAdmitted:false,gpuCertified:false,interiorErrorCertified:false};
  const sourceIdentity={},context={sourceIdentity,sourceGeneration:1,view,policy:'view'};
  const pin=captureTerrainViewPreparation(result,context);
  assert.equal(pin.matches(context),true);
  assert.equal(pin.matches({...context,view:mutable}),false);
  assert.throws(()=>captureTerrainViewPreparation(result,{...context,policy:'projected'}),/different view/);
  assert.equal(Object.isFrozen(metric),true);
});
