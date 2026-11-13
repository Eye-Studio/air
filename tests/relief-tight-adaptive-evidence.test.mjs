import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createReliefWavefront} from '../tools/relief-wavefront.mjs';
import {decodeReliefWavefront} from '../tools/relief-wavefront-packet.mjs';
import {decodeReliefSplitTimestamps} from '../tools/relief-split-profile.mjs';
import {checkReliefSplitChannels} from '../tools/relief-split-check.mjs';
for(const [archive,expectedMs]of [['relief-tight-adaptive-20261114',5.89824],['relief-exact-parent-adaptive-20261114',10.289152],['relief-tight-partition-adaptive-20261114',10.944512]])
test(archive+' retains exhausted rays as unknown without acceleration acceptance',()=>{
 const a=unzipSync(readFileSync(new URL('../docs/evidence/'+archive+'/gpu.zip',import.meta.url)));
 const json=n=>JSON.parse(Buffer.from(a[n]));
 const report=json('report.json'),rays=json('adaptive-rays.json'),scheduler=createReliefWavefront(rays,{epoch:1,maxQueries:32});
 assert.equal(rays.length,273);assert.equal(report.canonicalRayDiagnostic.maxQueries,32);
 let queries=0,gpuMs=0;
 for(let i=0;i<report.adaptive.batches.length;i++){
  const batch=scheduler.take(2461);assert.deepEqual(batch,json('adaptive-ticket-'+i+'.json'));
  const raw=Buffer.from(a['adaptive-work-'+i+'.bin']);checkReliefSplitChannels(raw);
  for(let o=0;o<raw.length;o+=96)assert.notEqual(raw.readUInt32LE(o+64),1);
  scheduler.complete(batch,decodeReliefWavefront(batch,raw));queries+=batch.length;
  const timing=decodeReliefSplitTimestamps(Buffer.from(a['adaptive-timestamps-'+i+'.bin']));
  assert.deepEqual(timing,report.adaptive.batches[i].gpuMs);gpuMs+=timing.total;
 }
 assert.deepEqual(scheduler.take(2461),[]);
 const final=scheduler.snapshot();for(const ray of final)ray.leaves.sort((a,b)=>a.lo-b.lo);
 assert.deepEqual(final,json('adaptive-final.json'));assert.equal(queries,8736);
 assert.ok(Math.abs(gpuMs-expectedMs)<1e-9);
 for(const ray of final){
  assert.equal(ray.queries,32);assert.equal(ray.status,'unknown');
  assert.equal(ray.leaves[0].lo,ray.lo);assert.equal(ray.leaves.at(-1).hi,ray.hi);
  ray.leaves.forEach((leaf,i)=>{if(i)assert.equal(ray.leaves[i-1].hi,leaf.lo);});
 }
 assert.equal(report.adaptive.clear,0);assert.equal(report.adaptive.unknown,273);
 assert.deepEqual(report.errors,[]);assert.equal(json('owner.json').passed,true);
});
