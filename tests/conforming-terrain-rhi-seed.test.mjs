import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';
import {matchConformingTerrainRhiSeed as match} from '../tools/helpers/conforming-terrain-rhi-seed.mjs';
import {runConformingTerrainRhiPreflight as preflight} from '../tools/conforming-terrain-rhi-preflight.mjs';

const sha=a=>createHash('sha256').update(a).digest('hex'),xyz=a=>({x:a[0],y:a[1],z:a[2]});
function synthetic(){
  const packet=new Float32Array(104);packet[0]=4;packet[15]=24;packet[61]=64;
  packet.set(Array.from({length:32},(_,i)=>i/16),28);packet.set(Array.from({length:32},(_,i)=>i/32),68);
  const frame=new Float32Array(124);frame.set([10.25,20.5,30.75],4);frame.set([-1000,-2000,-3000],56);frame[59]=12.5;frame[89]=100000;
  const sourceFrame={cameraPosition:[10.25,20.5,30.75],bodyCenter:[-1000,-2000,-3000],cameraHeight:12.5,bodyRadius:100000};
  const view={x:0,y:0,width:512,height:320,resolutionWidth:512,resolutionHeight:320,eyeOffsetX:0,
    camPos:xyz([10.25000000001,20.5,30.75]),camForward:xyz([0,0,-1]),camRight:xyz([1,0,0]),camUp:xyz([0,1,0]),
    camYaw:0,camPitch:0,camRoll:0,bodyCenter:xyz([-1000,-2000,-3000]),renderOrigin:xyz([700,800,900]),cameraHeight:12.5};
  const viewKey=createTerrainViewError({cameraPosition:[10.25000000001,20.5,30.75],forward:[0,0,-1],right:[1,0,0],up:[0,1,0],
    width:512,height:320,fov:70,pixels:.25,minimumMeters:.05,maximumMeters:1}).viewKey;
  const pointFrame=new Float32Array(64);pointFrame.set(packet.slice(28,60));pointFrame.set(packet.slice(68,100),32);
  const input={view,frame:{fov:70},packet:{globalReliefPointFrame:pointFrame}};
  const fixture={frame,scene:{relief:packet,metadata:{origin:[700,800,900]}},metadata:{origin:[700,800,900],cameraResidency:{requests:[]}}};
  const captureHashes={captureManifestSHA256:'c'.repeat(64),captureBinarySHA256:'d'.repeat(64)};
  const authority={archiveSHA256:'a'.repeat(64),packetBytes:new Uint8Array(packet.buffer.slice(0)),packetSHA256:sha(new Uint8Array(packet.buffer)),
    maskedFrameSHA256:sha(new Uint8Array(frame.buffer)),preparationFrame:sourceFrame,inputView:structuredClone(view),viewKey,
    renderOrigin:[700,800,900],restorationInputHashes:captureHashes};
  const restored={conforming:{mesh:{positions:Float64Array.from([0,0,0,1,0,0,0,1,0]),normals:Float32Array.from([0,0,1,0,0,1,0,0,1]),
    uvs:Float32Array.from([0,0,1,0,0,1]),indices:Uint32Array.from([0,1,2])},frame:{anchor:[-30,40,50],axes:[[1,0,0],[0,1,0],[0,0,1]]},
    metadata:{referenceOnly:true,runtimeAdmitted:false,gpuCertified:false,sourceQueries:2}},
    report:{status:'restored-geometry-reference-only',sourceVersion:4,archivedFiniteSampleEvidenceMatched:true,currentGenerationProven:false,
      gpuCertified:false,restorationSourceQueries:0,restorationSolves:0,restorationPreparationRuns:0,restorationCensusRuns:0,
      inputHashes:{...captureHashes,repairReceiptSHA256:'e'.repeat(64)},viewKey,vertices:3,triangles:1}};
  return {fixture,input,authority,restored};
}

test('exact synthetic gate snapshots mesh/view/source and leaves prep-relative anchor untouched',()=>{
  const a=synthetic(),before=structuredClone(a),r=match(a);assert.deepEqual(a,before);
  assert.equal(r.report.status,'conforming-seed-identity-matched');assert.equal(r.report.packetSHA256,a.authority.packetSHA256);
  assert.equal(r.report.masked124FrameSHA256,a.authority.maskedFrameSHA256);
  assert.deepEqual(r.seedTile.frame.anchor,[-30,40,50]);assert.notDeepEqual(r.seedTile.frame.anchor,[670,840,950]);
  assert.deepEqual(r.report.renderOrigin,[700,800,900]);assert.equal(r.report.seedConstructionSourceQueries,0);
  a.restored.conforming.mesh.positions.fill(NaN);a.fixture.scene.relief.fill(NaN);a.input.view.camPos.x=999;
  assert.ok(r.seedTile.mesh.positions.every(Number.isFinite));assert.equal(r.report.inputView.camPos.x,10.25000000001);
  for(const o of [r.report,r.seedTile,r.seedTile.metadata,r.seedTile.frame,r.seedTile.frame.anchor])assert.ok(Object.isFrozen(o));
  for(const k of ['sourceAuthenticityProven','currentGenerationProven','gpuCertified','runtimeAdmitted','fullFrameAccepted','ordinaryAccepted'])assert.equal(r.report[k],false);
});

test('exact packet/subview bytes and foreign-realm F32 frames are admitted without coercing authority',()=>{
  const a=synthetic(),backing=new Float32Array(a.fixture.scene.relief.length+8);
  backing.set(a.fixture.scene.relief,4);a.fixture.scene.relief=backing.subarray(4,4+104);assert.equal(match(a).report.packetSHA256,a.authority.packetSHA256);
  a.fixture.frame=vm.runInNewContext('new Float32Array('+JSON.stringify(Array.from(a.fixture.frame))+')');
  a.fixture.scene.relief=vm.runInNewContext('new Float32Array('+JSON.stringify(Array.from(a.fixture.scene.relief))+')');
  assert.equal(match(a).report.status,'conforming-seed-identity-matched');
});

test('only the specified124-word source mask is used; its five regions cannot drift',()=>{
  const a=synthetic();a.fixture.frame[120]=123;assert.equal(match(a).report.masked124FrameSHA256,a.authority.maskedFrameSHA256);
  for(const index of [4,5,6,56,57,58,59,89]){
    const b=synthetic();b.fixture.frame[index]+=1;assert.throws(()=>match(b),/masked124/);
  }
});

test('physical128 frame preserves the zeroed124 mask while malformed lengths reject',()=>{
  const a=synthetic(),physical=new Float32Array(128);physical.set(a.fixture.frame);
  physical.set([101,-202,303,-404],124);a.fixture.frame=physical;
  const first=match(a);assert.equal(first.report.physicalFixtureFrameWords,128);
  assert.equal(first.report.masked124FrameSHA256,a.authority.maskedFrameSHA256);
  physical.set([-11,22,-33,44],124);
  assert.equal(match(a).report.masked124FrameSHA256,first.report.masked124FrameSHA256);
  assert.equal(match(synthetic()).report.physicalFixtureFrameWords,124);
  for(const length of [0,90,123,125,126,127,129,132]){
    const b=synthetic(),frame=new Float32Array(length);frame.set(b.fixture.frame.subarray(0,Math.min(length,124)));
    b.fixture.frame=frame;assert.throws(()=>match(b),/physical124\/128/);
  }
  physical[127]=NaN;assert.throws(()=>match(a),/physical124\/128/);
});

test('packet/view/origin/uploaded point frame/restore identity mismatches reject rather than repin',()=>{
  const changes=[a=>{a.fixture.scene.relief[3]=1;},a=>{a.input.view.width=1024;},a=>{a.input.frame.fov=69;},
    a=>{a.input.view.camPos.x+=1e-9;},a=>{a.fixture.scene.metadata.origin[0]++;},a=>{a.input.view.renderOrigin.x++;},
    a=>{a.fixture.metadata.origin[1]++;},a=>{a.input.packet.globalReliefPointFrame[0]++;},
    a=>{a.restored.report.viewKey='foreign';},a=>{a.restored.report.inputHashes.captureBinarySHA256='0'.repeat(64);},
    a=>{a.restored.report.currentGenerationProven=true;},a=>{a.restored.report.restorationSourceQueries=1;}];
  for(const change of changes){const a=synthetic();change(a);assert.throws(()=>match(a));}
  const missing=synthetic();missing.authority.restorationInputHashes={};assert.throws(()=>match(missing),/capture hash authority/);
  if(typeof SharedArrayBuffer!=='undefined'){
    const a=synthetic(),packet=new Float32Array(new SharedArrayBuffer(104*4));packet.set(a.fixture.scene.relief);a.fixture.scene.relief=packet;
    assert.throws(()=>match(a),/actual composed/);
  }
});

test('standalone synthetic ports follow exact profile/residency/input order and disclose acquisition scope',async()=>{
  const root=mkdtempSync(join(tmpdir(),'rhi-seed-test-'));
  try{
    const a=synthetic(),calls=[];
    const r=await preflight('https://localhost:4196/',join(root,'pass.json'),{
      buildFixture:async({pointFetch})=>{calls.push('profile');assert.equal(typeof pointFetch,'function');return a.fixture;},
      composeCamera:async(f,origin)=>{calls.push('residency');assert.equal(f,a.fixture);assert.equal(origin,'https://localhost:4196/');return f;},
      makeInput:(f,size)=>{calls.push('input');assert.equal(f,a.fixture);assert.deepEqual(size,{width:512,height:320});return a.input;},
      makeSeed:(fixture,input)=>{calls.push('seed');return match({...a,fixture,input});}});
    assert.deepEqual(calls,['profile','residency','input','seed']);assert.equal(r.report.status,'identity-preflight-passed');
    assert.equal(r.report.acquisition.sourceQueries,null);assert.match(r.report.scope,/acquisition\/residency may query terrain/);
    assert.equal(r.report.gpuRuns,0);assert.equal(r.report.sourceCensusRuns,0);assert.equal(r.report.meshPreparationRuns,0);
    assert.equal(JSON.parse(readFileSync(join(root,'pass.json'))).snapshotOnly,true);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('output preflight/strict HTTPS precede acquisition; mismatch is terminal with no retry',async()=>{
  const root=mkdtempSync(join(tmpdir(),'rhi-seed-test-'));let calls=0;
  try{
    const old=join(root,'old.json');writeFileSync(old,'keep',{flag:'wx'});
    const buildFixture=async()=>{calls++;return synthetic().fixture;};
    await assert.rejects(()=>preflight('https://localhost:4196/',old,{buildFixture}),/NEW output/);assert.equal(calls,0);
    await assert.rejects(()=>preflight('https://localhost:4196/',join(root,'missing','new.json'),{buildFixture}));assert.equal(calls,0);
    await assert.rejects(()=>preflight('http://localhost:4196/',join(root,'bad-origin.json'),{buildFixture}),/HTTPS/);assert.equal(calls,0);
    const a=synthetic();a.input.frame.fov=69;
    await assert.rejects(()=>preflight('https://localhost:4196/',join(root,'reject.json'),{
      buildFixture:async()=>{calls++;return a.fixture;},composeCamera:async f=>f,makeInput:()=>a.input,
      makeSeed:(fixture,input)=>match({...a,fixture,input})}),/FOV70/);
    assert.equal(calls,1);assert.equal(JSON.parse(readFileSync(join(root,'reject.json'))).status,'identity-preflight-rejected');
    assert.equal(readFileSync(old,'utf8'),'keep');
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('production defaults retain pinned archive/origin and have no Dawn/TLS bypass or preparation path',()=>{
  const helper=readFileSync(new URL('../tools/helpers/conforming-terrain-rhi-seed.mjs',import.meta.url),'utf8');
  const cli=readFileSync(new URL('../tools/conforming-terrain-rhi-preflight.mjs',import.meta.url),'utf8');
  assert.match(helper,/b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5/);
  assert.match(helper,/renderOrigin:metadata\.origin\.slice\(\)/);
  assert.doesNotMatch(helper,/prepareAdaptivePackedReliefTile|samplePosition|solvePackedReliefRadial/);
  assert.doesNotMatch(cli,/from ['"].*(?:dawn|webgpu\.js)|NODE_TLS_REJECT_UNAUTHORIZED|rejectUnauthorized|spawn\(/);
  assert.match(cli,/buildRocketPadProfileFixture/);assert.match(cli,/withRocketCameraRelief/);assert.match(cli,/rocketRhiFrameInput/);
});
