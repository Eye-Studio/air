import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {checkReadbacks} from '../tools/forest-character-lighting-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
test('real character receiver GPU bytes retain independent shadow/fog controls',()=>{
 const archive=readFileSync(new URL('../docs/evidence/forest-character-receiver-20261109/gpu.zip',import.meta.url));
 assert.equal(sha(archive),'4010eac262dbdd786180b647e15871ab9ee2e997ddf14a88ea94a5d9b4859462');
 const files=unzipSync(archive),read=name=>{
  const b=files['forest-character-selected-gpu-20261109/'+name];assert.ok(b,name);return Buffer.from(b);
 };
 const report=JSON.parse(read('report.json'));
 for(const [name,pin] of Object.entries(report.pins)){
  const b=read(name);assert.equal(b.length,pin.bytes,name);assert.equal(sha(b),pin.sha256,name);
 }
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
 for(const key of ['astronautAccepted','ordinaryBrowserAccepted','performanceAccepted'])assert.equal(report[key],false);
 const fixture=JSON.parse(read('fixture.json')),raw={};
 for(const c of fixture.cases){
  const targets=raw[c.name]={};
  for(const target of ['color','hit','material'])targets[target]=read(c.name+'-'+target+'.bin');
  if(c.shadows)targets.shadow=read(c.name+'-shadow.bin');
 }
 const actual=checkReadbacks(raw);
 for(const [key,value]of Object.entries(actual))assert.deepEqual(value,report[key],key);
 const cleanup=JSON.parse(read('cleanup.json'));
 assert.equal(cleanup.destroyAttemptedForAllTracked,true);assert.deepEqual(cleanup.errors,[]);assert.deepEqual(cleanup.cleanupErrors,[]);
});
