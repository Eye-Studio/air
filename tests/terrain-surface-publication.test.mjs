import test from 'node:test';
import assert from 'node:assert/strict';
import {createTerrainSurfacePublication} from '../rhi/terrain-surface-publication.mjs';
import {createTerrainFrustumError} from '../engine/world/terrain-frustum-error.mjs';
import {captureTerrainViewPreparation} from '../engine/render/terrain-view-preparation.mjs';
const payload=g=>({generation:g,result:{status:'sampled-target-met',referenceOnly:true,runtimeAdmitted:false,
  gpuCertified:false,interiorErrorCertified:false,tile:{frame:{anchor:[0,0,0],axes:[[1,0,0],[0,1,0],[0,0,1]]},
    mesh:{positions:new Float64Array([0,0,0,1,0,0,0,0,1]),normals:new Float32Array(9),uvs:new Float32Array(6),indices:new Uint32Array([0,1,2])}}}});
function harness(){
  const requests=[],surfaces=[];
  const owner=createTerrainSurfacePublication({}, {createSurface:(_device,args)=>new Promise((resolve,reject)=>requests.push({args,resolve,reject}))});
  function complete(i){
    const calls=[],surface={calls,dead:0,beginFrame(){calls.push('begin');},encodeRaster(){calls.push('raster');},
      encodeQueries(){calls.push('query');},afterSubmit(){calls.push('submit');},discard(){calls.push('discard');},
      async dispose(){this.dead++;}};
    surfaces[i]=surface;requests[i].resolve(surface);return surface;
  }
  return {owner,requests,surfaces,complete};
}

const view=()=>({cameraPosition:[0,0,0],forward:[0,0,1],right:[1,0,0],up:[0,1,0],width:100,height:100,fov:90});
function localPayload(g,context){
  const value=payload(g);Object.assign(value.result,{status:'sampled-local-target-met',errorPolicy:'triangle-local',
    errorPolicyKey:createTerrainFrustumError(context.view).viewKey});return value;
}
test('view-local publication rejects stale source/view and cannot replace secondary queries',async()=>{
  const {owner,requests,complete}=harness(),context={sourceIdentity:{},sourceGeneration:4,view:view()};
  try{
    const value=localPayload(1,context);
    assert.throws(()=>owner.stage(value),/qualified/);assert.equal(requests.length,0);
    assert.throws(()=>owner.stageViewQualified(value,{...context,view:{...view(),fov:80}}),/different view/);
    const pending=owner.stageViewQualified(value,context);value.result.tile.mesh.positions.fill(99);
    assert.equal(requests[0].args.geometry.meshes[0].positions[0],0);
    const surface=complete(0);await pending;assert.equal(owner.publish(),true);
    for(const changed of [undefined,{...context,sourceIdentity:{}},{...context,sourceGeneration:5},
      {...context,view:{...view(),width:200}},{...context,view:{...view(),cameraPosition:[1,0,0]}}])
      assert.equal(owner.beginFrame(changed),false);
    assert.deepEqual(surface.calls,[]);assert.equal(owner.beginFrame(context),true);
    assert.throws(()=>owner.encodeQueries({},{}),/canonical secondary/);
    context.view.fov=80;assert.throws(()=>owner.encodeRaster({},0,{}),/changed/);
    context.view=view();assert.throws(()=>owner.encodeRaster({},0,{}),/changed/);
    assert.throws(()=>owner.afterSubmit({}),/Discard/);
    owner.discard();assert.deepEqual(surface.calls,['begin']);
    context.view=view();assert.equal(owner.beginFrame(context),true);
    owner.encodeRaster({},0,{});owner.afterSubmit({});assert.deepEqual(surface.calls,['begin','begin','raster','submit']);
  }finally{owner.dispose();await owner.whenIdle();}
});
test('view preparation pins policy metadata without promoting CPU geometry',()=>{
  const context={sourceIdentity:{},sourceGeneration:1,view:view()},value=localPayload(1,context);
  const captured=captureTerrainViewPreparation(value.result,context);assert.ok(Object.isFrozen(captured));
  context.view.cameraPosition[0]=10;assert.equal(captured.matches(context),false);
  assert.throws(()=>captureTerrainViewPreparation(value.result,{...context,sourceIdentity:new Float32Array(4)}),/identity/);
  assert.throws(()=>captureTerrainViewPreparation(value.result,{...context,sourceGeneration:0}),/identity/);
  assert.throws(()=>captureTerrainViewPreparation(value.result,{...context,policy:'constructor'}),/known/);
  assert.equal(value.result.runtimeAdmitted,false);assert.equal(value.result.interiorErrorCertified,false);
});
test('paired generation snapshots CPU arrays and publishes only at a frame boundary',async()=>{
  const {owner,requests,complete}=harness();try{
    const a=payload(1),p=owner.stage(a);a.result.tile.mesh.positions.fill(99);
    assert.equal(requests[0].args.geometry.meshes[0].positions[0],0);
    assert.equal(requests[0].args.planetMaterial,true);assert.equal(requests[0].args.rayPlaneDepth,true);
    assert.equal(owner.beginFrame(),false);assert.equal(owner.publish(),false);
    const first=complete(0);assert.equal((await p).status,'prepared');assert.equal(owner.publish(),true);
    assert.equal(owner.beginFrame(),true);const b=owner.stage(payload(2));complete(1);await b;
    assert.equal(owner.publish(),false);assert.throws(()=>owner.invalidate(),/Finish/);
    assert.equal(owner.snapshot().generation,2);assert.throws(()=>owner.dispose(),/Finish/);
    owner.encodeRaster({},0,{});owner.encodeQueries({},{});owner.afterSubmit({});
    assert.deepEqual(first.calls,['begin','raster','query','submit']);assert.equal(first.dead,0);
    assert.equal(owner.publish(),true);await owner.whenIdle();assert.equal(first.dead,1);
  }finally{owner.dispose();await owner.whenIdle();}
});
test('one in-flight and latest pending prevent stale GPU publication',async()=>{
  const {owner,requests,complete}=harness();try{
    const a=owner.stage(payload(1)),b=owner.stage(payload(2)),c=owner.stage(payload(3));
    assert.equal((await b).status,'superseded');assert.equal(requests.length,1);
    const stale=complete(0);assert.equal((await a).status,'superseded');assert.equal(owner.publish(),false);
    assert.equal(requests.length,2);complete(1);assert.equal((await c).status,'prepared');
    assert.equal(owner.publish(),true);assert.equal(owner.snapshot().current,3);
    await owner.whenIdle();assert.equal(stale.dead,1);
  }finally{owner.dispose();await owner.whenIdle();}
});
test('failed replacement preserves current; invalidation clears it for canonical fallback',async()=>{
  const {owner,requests,complete}=harness();try{
    const a=owner.stage(payload(1)),surface=complete(0);await a;owner.publish();
    const b=owner.stage(payload(2));requests[1].reject(Error('compile'));
    assert.equal((await b).status,'failed');assert.equal(owner.snapshot().current,1);
    owner.beginFrame();owner.discard({});owner.invalidate();assert.equal(owner.beginFrame(),false);
    await owner.whenIdle();assert.equal(surface.dead,1);
  }finally{owner.dispose();await owner.whenIdle();}
});
test('dispose during compilation retires late result and settles queued tickets',async()=>{
  const {owner,complete}=harness();const a=owner.stage(payload(1)),b=owner.stage(payload(2));
  owner.dispose();assert.equal((await b).status,'disposed');const late=complete(0);
  assert.equal((await a).status,'disposed');await owner.whenIdle();assert.equal(late.dead,1);
  assert.equal(owner.publish(),false);assert.throws(()=>owner.stage(payload(3)),/disposed/);
});
test('freshness and CPU qualification flags are not bypassed',async()=>{
  const {owner,complete}=harness();try{
    const p=owner.stage(payload(1));assert.throws(()=>owner.stage(payload(1)),/Fresh/);
    const bad=payload(2);bad.result.runtimeAdmitted=true;assert.throws(()=>owner.stage(bad),/Fresh/);
    complete(0);await p;owner.invalidate();assert.equal(owner.publish(),false);
  }finally{owner.dispose();await owner.whenIdle();}
});
test('retirement errors are observable rather than silently dropped',async()=>{
  const {owner,complete}=harness(),p=owner.stage(payload(1)),surface=complete(0);await p;owner.publish();
  surface.dispose=async()=>{throw Error('fence failed');};owner.dispose();
  await assert.rejects(owner.whenIdle(),/retirement/);
  assert.equal(owner.snapshot().failedRetirements,1);
  surface.dispose=async()=>{surface.dead++;};owner.retryRetirements();await owner.whenIdle();
  assert.equal(owner.snapshot().failedRetirements,0);assert.equal(surface.dead,1);
});
test('an empty frame can be cancelled without forwarding an unowned encoder',async()=>{
  const {owner,complete}=harness(),p=owner.stage(payload(1)),surface=complete(0);await p;owner.publish();
  surface.discard=()=>{throw Error('paired owner has no pending encoder');};
  owner.beginFrame();owner.discard({});assert.equal(owner.snapshot().frame,null);
  owner.invalidate();owner.dispose();await owner.whenIdle();assert.equal(surface.dead,1);
});
