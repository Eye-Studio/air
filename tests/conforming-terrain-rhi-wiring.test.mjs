import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const source=readFileSync(new URL('../tools/rocket-rhi-frame-gpu.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const sha=b=>createHash('sha256').update(b).digest('hex');
function admission(env){
  const start=source.indexOf('  assert.ok(process.env.AIR_SEEDED_TERRAIN_RHI'),end=source.indexOf('  const seedCapture=',start);
  assert.ok(start>0&&end>start);
  return new Function('assert','process',source.slice(start,end)+'return {seededTerrain,conformingTerrain,seededPrimary};')(assert,{env});
}

test('conforming admission is strict and exclusive before fixture/GPU work, defaults unchanged',()=>{
  assert.deepEqual(admission({}),{seededTerrain:false,conformingTerrain:false,seededPrimary:false});
  assert.deepEqual(admission({AIR_CONFORMING_TERRAIN_RHI:'1',AIR_ROCKET_CAMERA_RESIDENCY:'1'}),
    {seededTerrain:false,conformingTerrain:true,seededPrimary:true});
  assert.deepEqual(admission({AIR_SEEDED_TERRAIN_RHI:'1',AIR_ROCKET_CAMERA_RESIDENCY:'1'}),
    {seededTerrain:true,conformingTerrain:false,seededPrimary:true});
  assert.throws(()=>admission({AIR_CONFORMING_TERRAIN_RHI:'invalid'}),/Strict conforming/);
  assert.throws(()=>admission({AIR_CONFORMING_TERRAIN_RHI:'1'}),/actual camera residency/);
  assert.throws(()=>admission({AIR_CONFORMING_TERRAIN_RHI:'1',AIR_SEEDED_TERRAIN_RHI:'1'}),/excludes old seeded/);
  for(const flag of ['AIR_TERRAIN_ADAPTIVE_RHI','AIR_TERRAIN_PRIMARY_RHI','AIR_TERRAIN_PRIMARY_AUTHORITY',
    'AIR_ROCKET_NEAR_GROUND','AIR_ROCKET_UI_LIGHTING','AIR_LOCAL_EMITTER_DEMAND_RHI'])
    assert.throws(()=>admission({AIR_CONFORMING_TERRAIN_RHI:'1',AIR_ROCKET_CAMERA_RESIDENCY:'1',[flag]:'1'}),/Isolated seeded/);
});

async function selectSeed({conformingTerrain=false,seededTerrain=false}={}){
  const start=source.indexOf('  let seedTile=null,'),end=source.indexOf('  const solarMutationControl=',start);
  let body=source.slice(start,end);
  const importText="await import('./helpers/conforming-terrain-rhi-seed.mjs')";
  assert.equal(body.split(importText).length,2);body=body.replace(importText,'await loadSeed()');
  const calls=[],tile={mesh:{},frame:{anchor:[-30,40,50]},metadata:{runtimeAdmitted:false}},identity={masked124FrameSHA256:'a'.repeat(64)};
  const fixture={scene:{relief:new Float32Array([4])}},input={frame:{fov:70},view:{camPos:{x:0,y:0,z:0},
    camForward:{x:0,y:0,z:-1},camRight:{x:1,y:0,z:0},camUp:{x:0,y:1,z:0}}};
  const deps={assert,conformingTerrain,seededTerrain,fixture,input,renderWidth:512,renderHeight:320,
    loadSeed:async()=>{calls.push('lazy-import');return {buildConformingTerrainRhiSeed:(f,i)=>{
      calls.push('restore-and-pin');assert.equal(f,fixture);assert.equal(i,input);return {seedTile:tile,report:identity};}};},
    describeAdaptiveReliefRhiPatch:()=>{calls.push('old-descriptor');return {};},
    createTerrainFrustumError:()=>()=>.05,createPackedReliefSurface:()=>{calls.push('old-source');return {};},
    prepareAdaptivePackedReliefTile:()=>{calls.push('old-prepare');return {status:'sampled-local-target-met',tile};},
    save:async name=>{calls.push(name);}};
  const names=Object.keys(deps),fn=new AsyncFunction(...names,body+'return {seedTile,conformingSeedIdentity};');
  return {result:await fn(...Object.values(deps)),calls,tile,identity};
}

test('lazy conforming selection uses pinned restored mesh unchanged and never calls preparation',async()=>{
  const r=await selectSeed({conformingTerrain:true});
  assert.equal(r.result.seedTile,r.tile);assert.deepEqual(r.result.seedTile.frame.anchor,[-30,40,50]);
  assert.equal(r.result.conformingSeedIdentity,r.identity);
  assert.deepEqual(r.calls,['lazy-import','restore-and-pin','conforming-seed-identity.json']);
  assert.doesNotMatch(source,/^import .*conforming-terrain-rhi-seed/m);
});

test('ordinary selection is inert and legacy seeded preparation remains isolated',async()=>{
  const off=await selectSeed();assert.deepEqual(off.calls,[]);assert.equal(off.result.seedTile,null);
  const old=await selectSeed({seededTerrain:true});
  assert.deepEqual(old.calls,['old-descriptor','old-source','old-prepare','seed-terrain-preparation.json']);
  assert.equal(old.result.conformingSeedIdentity,null);
});

test('actual encoded124 mask and FOV/basis must match archived authority before raster resources',async()=>{
  const start=source.indexOf('          const actualSourceMask='),end=source.indexOf('\n        }\n        seedWords=await rasterFrame',start);
  assert.ok(start>0&&end>start);
  const words=new Float32Array(124);words.set([10,20,30],4);words.set([-100,-200,-300],56);words[59]=12;words[89]=6371000;words[7]=70;
  words.set([0,0,-1],72);words.set([1,0,0],76);words.set([0,1,0],80);
  const mask=new Float32Array(124);mask.set(words.slice(4,7),4);mask.set(words.slice(56,59),56);mask[59]=words[59];mask[89]=words[89];
  const identity={masked124FrameSHA256:sha(Buffer.from(mask.buffer))},v={camForward:{x:0,y:0,z:-1},camRight:{x:1,y:0,z:0},camUp:{x:0,y:1,z:0}};
  const saved=[],fn=new AsyncFunction('assert','sha','Buffer','seedViewWords','conformingSeedIdentity','input','v','xyz','save',source.slice(start,end));
  const invoke=w=>fn(assert,sha,Buffer,w,identity,{frame:{fov:70}},v,p=>[p.x,p.y,p.z],async(n,b)=>saved.push([n,b.length]));
  await invoke(words);assert.deepEqual(saved,[['conforming-encoded-source-mask.bin',496]]);
  for(const index of [4,56,59,89]){const bad=words.slice();bad[index]++;await assert.rejects(()=>invoke(bad),/archived conforming authority/);}
  const basis=words.slice();basis[73]=.1;await assert.rejects(()=>invoke(basis),/basis/);
  const fov=words.slice();fov[7]=71;await assert.rejects(()=>invoke(fov),/FOV/);
});

test('every candidate encode retains frozen source/view/pinhole guards',()=>{
  const start=source.indexOf('              for(const at of [4,5,6,7,56'),end=source.indexOf('              seedEncoder=',start);
  const fn=new Function('assert','inputs','seedViewWords','conformingTerrain',source.slice(start,end)),words=new Float32Array(124);
  fn(assert,{uniforms:words.slice()},words,true);
  for(const index of [4,7,56,59,72,76,80,89,10,107]){
    const changed=words.slice();changed[index]=1;assert.throws(()=>fn(assert,{uniforms:changed},words,true),/drift/);
  }
  const old=words.slice();old[10]=1;fn(assert,{uniforms:old},words,false);
});

test('same production capture/covered-fallback owner, prep-relative raster and ABBAAB480s protocol are reused',()=>{
  assert.match(source,/const seedCapture=seededPrimary\|\|exactTerrainRhi\?createSeededPrimaryRhiCapture\(\):null/);
  const start=source.indexOf('      if(seededPrimary){'),end=source.indexOf('      const captureAtmosphereFramePair=',start),branch=source.slice(start,end);
  assert.match(branch,/source:actual\.source/);assert.match(branch,/sceneBindGroupLayout:actual\.sceneBindGroupLayout/);
  assert.match(branch,/meshes:\[\{\.\.\.seedTile\.mesh,materialIndex:0\}\],\.\.\.seedTile\.frame,queryOrigin:seedTile\.frame\.anchor/);
  assert.match(branch,/colorView:actual\.groundTextureView,sampler:actual\.groundSampler/);
  assert.match(branch,/const sequence=\[false,true,true,false,false,true\]/);
  assert.match(branch,/i<8;i\+\+\)await draw\(true\)/);assert.match(branch,/i<16;i\+\+\)await draw\(true,true\)/);
  assert.match(branch,/await capture\('seeded-cohort-'/);assert.match(branch,/gpu:samples\.slice\(start\).*cpu:cpu\.slice\(cpuStart\).*counters:counters\.slice/);
  assert.match(branch,/performanceAccepted:false,ordinaryAccepted:false/);
  assert.doesNotMatch(branch,/renderOrigin.*\+|prepareAdaptive|createPackedReliefSurface/);
  const expression=source.slice(source.indexOf('{deadlineMs:')+12).split(',onOutput')[0];
  assert.equal(new Function('process','return '+expression)({env:{AIR_CONFORMING_TERRAIN_RHI:'1',AIR_ROCKET_CAMERA_RESIDENCY:'1'}}),480000);
});

test('depth route requires conforming camera route and keeps all experiment exclusions',()=>{
  const env={AIR_CONFORMING_TERRAIN_RHI:'1',AIR_ROCKET_CAMERA_RESIDENCY:'1',AIR_CONFORMING_TERRAIN_DEPTH:'1'};
  assert.equal(admission(env).conformingTerrain,true);
  assert.throws(()=>admission({AIR_CONFORMING_TERRAIN_DEPTH:'1'}),/requires conforming/);
  assert.throws(()=>admission({...env,AIR_CONFORMING_TERRAIN_DEPTH:'yes'}),/Strict conforming depth/);
  assert.throws(()=>admission({...env,AIR_TERRAIN_ADAPTIVE_RHI:'1'}),/Isolated seeded/);
  assert.match(source,/\.\.\.\(conformingDepth\?\{primaryHitDiagnostics:true\}:\{\}\)/);
});

test('primary snapshot copies raw streams after request and aborts only settled rejection',async()=>{
  const start=source.indexOf('        const capturePrimaryDepth=async role=>{'),end=source.indexOf("        if(conformingDepth)await capturePrimaryDepth('canonical');",start);
  const events=[],saved=[],snapshots=[],error=Error('read failed');let fail=false;
  const capture={arm:r=>events.push('arm:'+r),abort:e=>{assert.equal(e,error);events.push('abort');},take:r=>{
    events.push('take');return {width:512,height:320,hit0BytesPerRow:8192,hit2BytesPerRow:4096,hit0:Buffer.alloc(1),hit1:Buffer.alloc(1),hit2:Buffer.alloc(1)};}};
  const fn=new AsyncFunction('primaryDepthCapture','rhi','save','depthSnapshots',source.slice(start,end)+'return capturePrimaryDepth;');
  const run=await fn(capture,{async getPrimaryHitSnapshot(){events.push('request');if(fail)throw error;events.push('settled');return {serial:1,generation:2};}},async(n,b)=>saved.push([n,b]),snapshots);
  await run('canonical');assert.deepEqual(events,['arm:canonical','request','settled','take']);assert.equal(saved.length,4);
  assert.equal(snapshots[0].generation,2);fail=true;await assert.rejects(()=>run('candidate'),e=>e===error);
  assert.deepEqual(events.slice(-3),['arm:candidate','request','abort']);
});

test('depth candidate returns before ABBAAB and readback/observer cleanup precedes seed disposal',()=>{
  const branch=source.slice(source.indexOf('      if(seededPrimary){'),source.indexOf('      const captureAtmosphereFramePair='));
  assert.ok(branch.indexOf("capturePrimaryDepth('canonical')")<branch.indexOf('seedWords=await rasterFrame'));
  const depth=branch.slice(branch.indexOf('        if(conformingDepth){\n          seedEnabled=true;'),branch.indexOf('        const sequence='));
  assert.equal((depth.match(/await draw\(true\)/g)||[]).length,1);
  assert.ok(depth.indexOf("capturePrimaryDepth('candidate')")<depth.indexOf('seedTextureCapture.capture()'));
  assert.match(depth,/coverageAccepted:false,qualityAccepted:false/);assert.match(depth,/return;/);
  assert.ok(source.indexOf('()=>primaryDepthCapture?.close()')<source.indexOf('cleanup.push(()=>seedOwner?.dispose()'));
  assert.ok(source.indexOf('()=>seedTextureCapture?.close()')<source.indexOf('cleanup.push(()=>seedOwner?.dispose()'));
});
