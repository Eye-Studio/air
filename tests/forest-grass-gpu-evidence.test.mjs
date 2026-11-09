import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {checkCapture} from '../tools/forest-grass-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const open=(path,pin)=>{
 const b=readFileSync(new URL('../docs/evidence/'+path+'/gpu.zip',import.meta.url));assert.equal(sha(b),pin);
 const files=unzipSync(b);return(folder,name)=>{const x=files[folder+'/'+name];assert.ok(x,name);return Buffer.from(x);};
};
test('packed instance uploads preserve all actual before/after GPU frames byte-for-byte',()=>{
 const before=open('forest-grass-before-upload-20261109','102ab4a4d5d17ad92be9634a29163b4c96615ff79f89c5b8b1292af14ed834ce');
 const after=open('forest-grass-packed-20261109','9a603a6467821489ffffdb6342d1e8ad60e6d608c7808bc835265a6ee0799ca5');
 const readBefore=n=>before('forest-grass-draw-20261109',n),readAfter=n=>after('forest-grass-packed-20261109',n);
 for(const read of [readBefore,readAfter]){
  const index=JSON.parse(read('index.json'));for(const [name,pin]of Object.entries(index.pins)){
   const bytes=read(name);assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
  }
 }
 const a=JSON.parse(readBefore('report.json')),b=JSON.parse(readAfter('report.json'));
 for(const report of [a,b]){assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);assert.equal(report.records.length,21);}
 for(const record of b.records){
  const raw={};for(const name of ['color','hit','material']){
   raw[name]=readAfter(record.name+'-'+name+'.bin');assert.deepEqual(raw[name],readBefore(record.name+'-'+name+'.bin'));
  }
  const measured=checkCapture(raw,{empty:['disabled','omitted'].includes(record.name),moving:record.name==='move'});
  assert.equal(measured.covered,record.covered);assert.equal(measured.motion,record.motion);
 }
 assert.equal(b.records[0].instances,7979);assert.equal(b.records[0].triangles,15958);
 const dense=n=>after('forest-dense-scene-20261109',n),report=JSON.parse(dense('report.json'));
 for(const [name,pin]of Object.entries(report.pins)){const bytes=dense(name);assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);}
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);assert.ok(report.grassPixels>1000);
 assert.deepEqual(dense('depth.bin'),dense('after-depth.bin'));assert.deepEqual(dense('material.bin'),dense('after-material.bin'));
});

test('height-only terrain queries preserve every final grass GPU attachment',()=>{
 const packed=open('forest-grass-packed-20261109','9a603a6467821489ffffdb6342d1e8ad60e6d608c7808bc835265a6ee0799ca5');
 const final=open('forest-grass-height-fast-20261109','fcc4a63fcc788b669ab93aad5eeea1269ae130f017a0162cf9e7bbef544bd819');
 const read=n=>final('forest-grass-height-fast-20261109',n);
 const index=JSON.parse(read('index.json'));
 for(const [name,pin]of Object.entries(index.pins)){
  const bytes=read(name);assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
 }
 const report=JSON.parse(read('report.json'));
 assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.records.length,21);
 for(const record of report.records){
  const raw={};for(const name of ['color','hit','material']){
   raw[name]=read(record.name+'-'+name+'.bin');
   assert.deepEqual(raw[name],packed('forest-grass-packed-20261109',record.name+'-'+name+'.bin'));
  }
  const measured=checkCapture(raw,{empty:['disabled','omitted'].includes(record.name),moving:record.name==='move'});
  assert.equal(measured.covered,record.covered);assert.equal(measured.motion,record.motion);
 }
});
