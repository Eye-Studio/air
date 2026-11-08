import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createDiffuseSkyFieldBakeWGSL} from '../shaders/webgpu/diffuse-sky-field.mjs';
import {packSkyRadianceFieldBake} from '../rhi/webgpu-sky-radiance-field.mjs';

const root=new URL('../docs/evidence/sky-radiance-owner-20261109/',import.meta.url);
const read=name=>readFile(new URL(name,root)),sha=b=>createHash('sha256').update(b).digest('hex');
const raw=await read('report.json'),report=JSON.parse(raw),checks=report.ownerChecks;
assert.equal(sha(raw),'1aa488c85695f1f1344364eb9ac14584324914087cdeefd87f760594bc954e8e');

test('historical time-tick GPU owner receipt authenticates bake sources; not serial GPU requalification',async()=>{
 assert.equal(report.executionPassed,true);assert.equal(report.mode,'owner');
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
 assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
 for(const [name,pin]of Object.entries(report.pins)){
  assert.match(name,/^[a-zA-Z0-9_.-]+$/);const bytes=await read(name);
  assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
 }
 const h=await loadRayTransport('glass'),canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{...report.params,renderSampleTick:false});
 assert.equal((await read('canonical.wgsl')).toString(),canonical);
 assert.equal((await read('owner-bake.wgsl')).toString(),createDiffuseSkyFieldBakeWGSL({canonical,
  selectStageModuleSource:h.window.EngineWgslModuleSelector.selectStageModuleSource}));
});

test('real Sun change, anchor movement, OFF, return and disposal obey ownership contract',async()=>{
 const first=await read('owner-first-field.bin'),dimmer=await read('owner-dimmer-field.bin');
 const moved=await read('owner-moved-field.bin'),returned=await read('owner-return-field.bin');
 assert.equal(first.length,64*32*16);assert.deepEqual(first,returned);
 assert.notDeepEqual(moved,first);assert.deepEqual(returned,await read('field-rgba32.bin'));
 let positive=0;
 for(let i=0;i<first.length;i+=16){
  assert.equal(first.readFloatLE(i+12),1);assert.equal(dimmer.readFloatLE(i+12),1);
  for(let c=0;c<3;c++){
   const value=first.readFloatLE(i+c*4);assert.ok(Number.isFinite(value)&&value>=0);
   if(value>.001)positive++;
   assert.equal(dimmer.readFloatLE(i+c*4),value*.5);
   assert.ok(Number.isFinite(moved.readFloatLE(i+c*4)));
  }
 }
 assert.ok(positive>100);
 for(const key of ['sunHalfExact','anchorMovementChangesRadiance','offDropsAdmission','returnExact'])assert.equal(checks[key],true);
 assert.equal(checks.statusBeforeDispose.phase,'ready');assert.equal(checks.statusBeforeDispose.liveResources,1);
 assert.equal(checks.statusBeforeDispose.textureAllocations,4);assert.equal(checks.statusBeforeDispose.textureRetirements,3);
 assert.equal(checks.statusAfterDispose.phase,'disposed');assert.equal(checks.statusAfterDispose.liveResources,0);
 assert.equal(checks.statusAfterDispose.pendingBuilds,0);assert.equal(checks.statusAfterDispose.textureRetirements,4);
 assert.deepEqual(checks.statusAfterDispose.cleanupErrors,[]);
});

test('actual adapter packet uses F64 world anchor and body centre before F32 conversion',async()=>{
 const descriptor=JSON.parse(checks.statusBeforeDispose.key),packed=packSkyRadianceFieldBake(descriptor);
 assert.deepEqual(Buffer.from(packed.frame.buffer),await read('owner-frame.bin'));
 assert.deepEqual(Buffer.from(packed.config.buffer),await read('owner-config.bin'));
 const moved={...descriptor,anchor:descriptor.anchor.map((v,i)=>v+descriptor.up[i]*1000)};
 assert.deepEqual(Buffer.from(packSkyRadianceFieldBake(moved).frame.buffer),await read('owner-moved-frame.bin'));
 const frame=await read('owner-frame.bin'),movedFrame=await read('owner-moved-frame.bin');
 assert.ok(Math.abs(movedFrame.readFloatLE(59*4)-frame.readFloatLE(59*4)-1000)<.01);
 for(const index of [4,5,6])assert.equal(frame.readFloatLE(index*4),0,'Anchor-relative camera');
});

test('owner-backed field preserves visibility and selected receiver error budget',async()=>{
 const fixture=JSON.parse(await read('fixture.json')),cached=await read('results.bin'),reference=await read('reference-results.bin');
 assert.deepEqual(reference,await readFile(new URL('../docs/evidence/earth-house-sky-20261109/results.bin',import.meta.url)));
 const sums=fixture.samples.map(s=>({name:s.name,reference:[0,0,0],cached:[0,0,0]}));
 fixture.rays.forEach((ray,i)=>{
  assert.equal(cached.readFloatLE(i*32+12),reference.readFloatLE(i*32+12));
  for(let c=0;c<3;c++){
   sums[ray.sample_index].reference[c]+=reference.readFloatLE(i*32+c*4)*ray.weight;
   sums[ray.sample_index].cached[c]+=cached.readFloatLE(i*32+c*4)*ray.weight;
  }
 });
 for(const sum of sums){sum.relative=sum.cached.map((v,c)=>Math.abs(v-sum.reference[c])/Math.max(sum.reference[c],1e-8));
  assert.ok(sum.relative.every(v=>v<.02));}
 assert.deepEqual(sums,report.fieldComparison.errorsBySample);
 assert.equal(report.fieldComparison.bakeGpuMs,null,'Empty timestamp marker is not an owner bake benchmark');
});
