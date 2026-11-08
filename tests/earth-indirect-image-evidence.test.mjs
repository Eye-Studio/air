import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
import {buildEarthHouseImageFixture} from '../tools/helpers/earth-house-image-fixture.mjs';
import {analyzeEarthHouseFloor} from '../tools/helpers/earth-house-image-analysis.mjs';
import {createDiffuseSkyFieldConsumerWGSL} from '../shaders/webgpu/diffuse-sky-field.mjs';

const root=new URL('../docs/evidence/earth-indirect-image-20261109/',import.meta.url);
const read=name=>readFile(new URL(name,root)),sha=b=>createHash('sha256').update(b).digest('hex');
const bytes=await read('report.json'),report=JSON.parse(bytes),fixture=JSON.parse(await read('fixture.json'));
assert.equal(sha(bytes),'b491ab90f5f0fa5b9751f5e48c691aafc3f12884a0fbeb701ba714bb96e74652');

test('historical time-tick Earth image pins geometry, packets and pass sources; not serial whole-frame GPU requalification',async()=>{
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
 for(const key of ['ordinaryAccepted','qualityAccepted','performanceAccepted'])assert.equal(report[key],false);
 for(const [name,pin]of Object.entries(report.pins)){
  assert.match(name,/^[a-zA-Z0-9_.-]+$/);const data=await read(name);
  assert.equal(data.length,pin.bytes,name);assert.equal(sha(data),pin.sha256,name);
 }
 const actual=await buildEarthHouseImageFixture();
 assert.deepEqual(fixture,JSON.parse(JSON.stringify(actual)));
 assert.deepEqual(await read('frame.bin'),Buffer.from(actual.frame.buffer));
 assert.deepEqual(await read('binding16.bin'),Buffer.from(new Float32Array(actual.terrain).buffer));
 const h=await loadRayTransport('glass'),select=h.window.EngineWgslModuleSelector.selectStageModuleSource;
 for(const role of ['trace','direct','indirect','legacy']){
  const name=role==='legacy'?'indirect':role;
  const source=select(h.manifest.buildRayPassWGSL(h.ray,name,{...report.params,renderSampleTick:false,...(role==='legacy'?{physicalIndirect:false}:{})}),name+'Main');
  assert.equal((await read(role+'.wgsl')).toString(),source);
 }
 assert.equal((await read('cached.wgsl')).toString(),createDiffuseSkyFieldConsumerWGSL({canonical:(await read('indirect.wgsl')).toString(),selectStageModuleSource:select}));
});

async function means(){
 const N=report.width*report.height,result={};
 for(const role of ['direct','legacy','indirect','cached']){
  const average=new Float64Array(N*3),count=role==='direct'?1:16;
  for(let tick=0;tick<count;tick++){
   const b=await read(role==='direct'?'direct.bin':`${role}-${tick}.bin`);assert.equal(b.length,N*8);
   for(let i=0;i<N;i++)for(let c=0;c<3;c++){
    const value=decodeHalf(b.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(value));average[i*3+c]+=value/count;
   }
  }
  const stored=await read(role+'-mean-f64.bin');assert.equal(stored.length,N*24);
  average.forEach((value,i)=>assert.equal(value,stored.readDoubleLE(i*8)));
  const png=PNG.sync.read(await read(role+'.png'));assert.equal(png.width,report.width);assert.equal(png.height,report.height);
  for(let i=0;i<N;i++){
   for(let c=0;c<3;c++){const v=Math.max(0,average[i*3+c]);assert.equal(png.data[i*4+c],Math.round(255*Math.pow(v/(1+v),1/2.2)));}
   assert.equal(png.data[i*4+3],255);
  }
  result[role]=average;
 }
 return result;
}

test('raw sixteen-dispatch means and displayed images reproduce selected energy comparison',async()=>{
 const images=await means();let difference=0,energy=0,physical=0,legacy=0,positive=0;
 for(let i=0;i<report.width*report.height;i++){
  if([0,1,2].some(c=>images.indirect[i*3+c]>images.direct[i*3+c]+.001))positive++;
  for(let c=0;c<3;c++){
   const j=i*3+c;difference+=Math.abs(images.cached[j]-images.indirect[j]);energy+=Math.abs(images.indirect[j]);
   physical+=images.indirect[j]-images.direct[j];legacy+=images.legacy[j]-images.direct[j];
  }
 }
 assert.equal(difference/energy,report.relativeL1);assert.ok(report.relativeL1<.02);
 assert.equal(physical,report.indirectEnergy);assert.equal(legacy,report.legacyEnergy);assert.equal(positive,report.positivePixels);
});

test('authored doorway floor receives indirect light while direct floor RGB is zero',async()=>{
 const analysis=analyzeEarthHouseFloor({fixture,hit:await read('hit.bin'),images:await means()});
 assert.equal(analysis.pixelCount,860);assert.equal(analysis.mean.direct,0);
 assert.ok(analysis.physicalFill>analysis.legacyFill*2);
 assert.ok(analysis.physicalFill>0&&analysis.cachedFill>0);
 assert.ok(Math.abs(analysis.cachedFill-analysis.physicalFill)/analysis.physicalFill<.02);
});

test('raw timestamp order is complete but nonstationary and does not certify FPS',async()=>{
 const b=await read('timestamps.bin');assert.equal(b.length,800);
 assert.equal(report.order.length,48);const indices=new Set([0,2]);
 for(const entry of report.order){assert.ok(!indices.has(entry.queryStart));indices.add(entry.queryStart);
  assert.ok(entry.tick>=0&&entry.tick<16);assert.ok(['legacy','indirect','cached'].includes(entry.role));
  assert.ok(b.readBigUInt64LE((entry.queryStart+1)*8)>b.readBigUInt64LE(entry.queryStart*8));}
 assert.equal(indices.size,50);assert.equal(report.performanceAccepted,false);
 assert.ok(report.compileTimes.direct>50000,'This receipt captures the combined reference, not production tiled Direct');
});
