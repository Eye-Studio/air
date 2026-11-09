import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeHalf} from '../tools/helpers/half-float.mjs';
const archive=readFileSync(new URL('../docs/evidence/rocket-smoke-fuller-grass-20261110/gpu.zip',import.meta.url));
assert.equal(createHash('sha256').update(archive).digest('hex'),'032ff924bfefa320d75d8c2f8c206cca7e6f21fa8acbd38aeed7dc715a5e100f');
const files=unzipSync(archive),read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
test('retained real smoke draw is warm under exhaust and dark but opaque after night cutoff',()=>{
 const particles=JSON.parse(read('smoke/particles.json')),report=JSON.parse(read('smoke/report.json'));
 assert.deepEqual(report.errors,[]);assert.equal(report.records.length,3);
 const centers={};for(const record of report.records){
  const bytes=read('smoke/'+record.name+'.bin');assert.equal(bytes.length,128*128*8);
  centers[record.name]=Array.from({length:4},(_,k)=>decodeHalf(bytes.readUInt16LE((64*128+64)*8+k*2)));
  assert.deepEqual(centers[record.name],record.center);
 }
 const on=centers['night-burning'],off=centers['night-cutoff'],day=centers['day-cutoff'];
 assert.ok(on[0]>off[0]+.01&&on[0]>on[2]);assert.ok(off[0]<.04);assert.equal(off[0],off[2]);assert.ok(day[0]>off[0]+.01);
 assert.ok(particles[1].particles.every(p=>p.opacity>.5&&p.color.every(v=>v===0)));
 assert.match(read('smoke/executed.wgsl').toString(),/1.0 - exp\(-tau \* chord \* lobes\)/);
});
test('fuller grass retains the same actual instance budget and covers more near-field pixels',()=>{
 const a=read('grass-before/near-hit.bin'),b=read('grass-after/near-hit.bin');assert.equal(a.length,1280*720*16);assert.equal(b.length,a.length);
 let nearer=0,farther=0;
 for(let i=12;i<a.length;i+=16){const x=a.readFloatLE(i),y=b.readFloatLE(i);assert.ok(Number.isFinite(x)&&Number.isFinite(y));
  if(x>0&&y>0){if(x-y>.005)nearer++;if(y-x>.005)farther++;}}
 assert.equal(nearer,269194);assert.equal(farther,1,'Retain the actual raster interpolation outlier, not a fabricated all-nearer control');
 for(const name of ['grass-before','grass-after']){
  const report=JSON.parse(read(name+'/report.json')),near=report.records.find(r=>r.name==='near');
  assert.equal(near.grassInstances,name==='grass-before'?31896:31900);assert.ok(near.grassInstances<=32768);
  assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);assert.deepEqual(report.errors,[]);
 }
 assert.match(read('grass-after/source-engine__render__forest-grass-instances.mjs').toString(),/height=profile==='dense'\?\.22\+random\(\)\*\.43/);
});
