import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeHalf} from '../tools/helpers/half-float.mjs';
import {checkReadbacks} from '../tools/forest-character-lighting-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
let files;
function open(folder){
 if(!files){const zip=readFileSync(new URL('../docs/evidence/forest-cascade-20261109/gpu.zip',import.meta.url));
  assert.equal(sha(zip),'47c85326889e24ae92cde6bc3f0aaa63625fed24a292b0be42f04178493bd057');files=unzipSync(zip);}
 return name=>{const bytes=files[folder+'/'+name];assert.ok(bytes,name);return Buffer.from(bytes);};
}
function authenticate(read,pins){
 for(const[name,pin]of Object.entries(pins)){const b=read(name);assert.equal(b.length,pin.bytes,name);assert.equal(sha(b),pin.sha256,name);}
}

test('actual full forest near/far MRT controls and producer timings are authenticated, not report-only',()=>{
 const read=open('forest-cascade-aggregate16-20261109');authenticate(read,JSON.parse(read('index.json')).pins);
 const report=JSON.parse(read('report.json')),fixture=JSON.parse(read('fixture.json'));
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);assert.equal(report.records.length,15);
 assert.equal(report.performanceAccepted,false);assert.equal(report.ordinaryAccepted,false);assert.equal(report.nativeAccepted,false);
 assert.ok(fixture.trees>1000);assert.ok(fixture.treeTriangles>30000);assert.equal(report.mapMeasurementRepetitions,16);
 const captures={};let changed=0,darkened=0;
 for(const record of report.records){
  const raw=Object.fromEntries(['before','after','hit','material'].map(name=>[name,read(record.name+'-'+name+'.bin')]));captures[record.name]=raw;
  let pixels=0;for(let i=0;i<fixture.W*fixture.H;i++){
   const d=raw.hit.readFloatLE(i*16+12);assert.ok(Number.isFinite(d));if(d>0)pixels++;
   for(const name of ['before','after'])for(let c=0;c<3;c++){const v=decodeHalf(raw[name].readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(v)&&v>=0);}
  }
  assert.equal(pixels,record.surfacePixels);assert.ok(record.grassInstances>7000);
  if(record.mapPasses){const bytes=read(record.name+'-timestamps.bin');assert.equal(bytes.length,record.mapPasses*16);
   for(let j=0;j<record.mapPasses;j++){const ns=bytes.readBigUInt64LE(j*16+8)-bytes.readBigUInt64LE(j*16);assert.ok(ns>0n);assert.equal(Number(ns)/1e6/16,record.gpuMapMs[j]);}}
 }
 assert.deepEqual(captures.far.hit,captures.near.hit);assert.deepEqual(captures.far.material,captures.near.material);
 assert.deepEqual(read('far-far-depth.bin'),read('near-far-depth.bin'));
 assert.equal(read('near-near-depth.bin').length,1024*1024*4);
 for(const key of ['before','after','hit','material'])assert.deepEqual(captures['night-far'][key],captures['night-near'][key]);
 for(let i=0;i<fixture.W*fixture.H;i++){
  if(!captures.far.before.subarray(i*8,i*8+6).equals(captures.near.before.subarray(i*8,i*8+6)))changed++;
  if(decodeHalf(captures['no-shadows'].before.readUInt16LE(i*8))>decodeHalf(captures.near.before.readUInt16LE(i*8))+.0001)darkened++;
 }
 assert.equal(changed,report.changed);assert.equal(darkened,report.darkened);assert.ok(changed>100&&darkened>100);
 assert.notDeepEqual(captures.near.before,captures['no-trees'].before);assert.notDeepEqual(captures.move.hit,captures.near.hit);
});

test('actual character320B/binding2 six controls retain GPU shadow and fog witnesses',()=>{
 const read=open('character-cascade-six-control-20261109'),report=JSON.parse(read('report.json'));authenticate(read,report.pins);
 const raw={};for(const name of ['direct','shadow','caster-omitted','fog','shadow-fog','receiver-omitted']){
  raw[name]=Object.fromEntries(['color','hit','material'].map(key=>[key,read(name+'-'+key+'.bin')]));
  assert.equal(read(name+'-packet.bin').length,320);
  if(['shadow','caster-omitted','shadow-fog'].includes(name)){
   raw[name].shadow=read(name+'-shadow.bin');raw[name].nearShadow=read(name+'-nearShadow.bin');
  }
 }
 const measured=checkReadbacks(raw,{cascadedSunShadows:true});
 for(const key of ['receiverPixels','shadowWitnesses','litWitnesses','fogWitnesses','maxFogError'])assert.equal(measured[key],report[key]);
 assert.equal(measured.receiverPixels,2304);assert.ok(measured.shadowWitnesses>=4&&measured.fogWitnesses>=4);
});
