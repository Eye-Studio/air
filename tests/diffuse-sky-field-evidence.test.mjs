import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createDiffuseSkyFieldWGSL,diffuseSkyFieldSample} from '../shaders/webgpu/diffuse-sky-field.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const root=new URL('../docs/evidence/diffuse-sky-field-20261109/',import.meta.url);
const read=name=>readFile(new URL(name,root));
const sha=b=>createHash('sha256').update(b).digest('hex');
const rawReport=await read('report.json'),report=JSON.parse(rawReport),comparison=report.fieldComparison;
assert.equal(sha(rawReport),'6e4a8ab947a88007b68c96c357b3847b7b97e3817e8ce960940080083a0fa016');

test('historical time-tick sky field receipt pins bake/lookup sources; not serial GPU requalification',async()=>{
 assert.equal(report.executionPassed,true);assert.equal(report.mode,'field');
 assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
 assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
 for(const [name,pin]of Object.entries(report.pins)){
  assert.match(name,/^[a-zA-Z0-9_.-]+$/);const data=await read(name);
  assert.equal(data.length,pin.bytes,name);assert.equal(sha(data),pin.sha256,name);
 }
 assert.equal((await read('field-helper.wgsl')).toString(),createDiffuseSkyFieldWGSL());
 assert.deepEqual(await read('reference-results.bin'),await readFile(new URL('../docs/evidence/earth-house-sky-20261109/results.bin',import.meta.url)));
 const h=await loadRayTransport('glass'),canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{...report.params,renderSampleTick:false});
 assert.equal((await read('canonical.wgsl')).toString(),canonical);
 const bake=(await read('bake.wgsl')).toString(),lookup=(await read('executed.wgsl')).toString(),select=h.window.EngineWgslModuleSelector;
 assert.doesNotMatch(lookup,/fn integrateAtmosphere/);
 for(const name of ['getDiffuseSkyColorAt','integrateAtmosphereSegmentAt','heightAboveGravityBody'])
  assert.equal(select.functionRange(bake,name).text,select.functionRange(canonical,name).text);
 for(const name of ['intersectBox','intersectSphere'])
  assert.equal(select.functionRange(lookup,name).text,select.functionRange(canonical,name).text);
});

test('GPU manual bilinear sky lookup matches independent CPU reconstruction',async()=>{
 const config=await read('field-config.bin'),rays=await read('rays.bin'),field=await read('field-rgba32.bin'),results=await read('results.bin');
 const [width,height]=comparison.fieldSize;
 assert.equal(field.length,width*height*16);assert.equal(config.length,64);
 const axis=offset=>Array.from({length:3},(_,i)=>config.readFloatLE(offset+i*4));
 const east=axis(16),up=axis(32),north=axis(48);
 const load=(x,y)=>Array.from({length:3},(_,c)=>field.readFloatLE((y*width+x)*16+c*4));
 let maximum=0;
 for(let i=0;i<rays.length/32;i++){
  const input=Array.from({length:3},(_,c)=>rays.readFloatLE(i*32+16+c*4));
  const length=Math.hypot(...input),direction=input.map(v=>v/length);
  const expected=diffuseSkyFieldSample([width,height],load,direction,east,up,north);
  for(let c=0;c<3;c++){
   const difference=Math.abs(expected[c]-results.readFloatLE(i*32+16+c*4));
   maximum=Math.max(maximum,difference);assert.ok(difference<1e-5,`${i}/${c}: ${difference}`);
  }
 }
 assert.ok(maximum>0,'Independent F64 interpolation is not a copied GPU result');
});

test('selected receiver energy errors and visibility are recomputed from raw results',async()=>{
 const fixture=JSON.parse(await read('fixture.json')),cached=await read('results.bin'),reference=await read('reference-results.bin');
 const sums=fixture.samples.map(s=>({name:s.name,reference:[0,0,0],cached:[0,0,0]}));
 let maxRayAbsoluteError=0;
 fixture.rays.forEach((r,i)=>{
  assert.equal(cached.readFloatLE(i*32+12),reference.readFloatLE(i*32+12),'Visibility is unchanged');
  for(let c=0;c<3;c++){
   const exact=reference.readFloatLE(i*32+c*4),value=cached.readFloatLE(i*32+c*4);
   maxRayAbsoluteError=Math.max(maxRayAbsoluteError,Math.abs(exact-value));
   sums[r.sample_index].reference[c]+=exact*r.weight;sums[r.sample_index].cached[c]+=value*r.weight;
  }
 });
 for(const s of sums){
  s.relative=s.cached.map((v,c)=>Math.abs(v-s.reference[c])/Math.max(s.reference[c],1e-8));
  assert.ok(s.relative.every(v=>v<.02),'Preset selected receiver error budget');
 }
 assert.deepEqual(sums,comparison.errorsBySample);assert.equal(maxRayAbsoluteError,comparison.maxRayAbsoluteError);
 assert.ok(maxRayAbsoluteError>.03,'Receiver mean tolerance must not be presented as a pointwise error bound');
});

test('timestamp batches retain raw spans and repetition-normalized component times',async()=>{
 const bytes=await read('timestamps.bin');assert.equal(bytes.length,50*8);
 assert.deepEqual(comparison.repetitions,{bake:32,transport:128});
 const spans=Array.from({length:25},(_,i)=>{
  const start=bytes.readBigUInt64LE(i*16),end=bytes.readBigUInt64LE(i*16+8);
  assert.ok(end>start,'Batched interval must exceed timer quantization');return Number(end-start)/1e6;
 });
 assert.deepEqual(spans,comparison.rawGpuSpansMs);assert.equal(comparison.bakeGpuMs,spans[0]/32);
 for(let i=0;i<12;i++){
  assert.equal(comparison.referenceGpuMs[i],spans[1+i*2]/128);
  assert.equal(comparison.cachedGpuMs[i],spans[2+i*2]/128);
 }
 // Numerical fixture authentication, not a speed gate for arbitrary hardware.
 assert.equal(report.performanceAccepted,false);
});
