import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
const bytes=readFileSync(new URL('../docs/evidence/direct-shadow-queries-20261110/qualification.zip',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(bytes.length,970225);assert.equal(sha(bytes),'37cfaf3f8e28a218580dd41e8771f4cf043bf77b6b9ae34c123de681d7983e50');
const files=unzipSync(bytes),read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
for(const variant of ['qualified','unlit'])test(`retained real ${variant} local-light stage execution matches original F32 and rejects unfinished work`,()=>{
 const path=`direct-shadow-query-gpu-${variant}-20261110/`,report=JSON.parse(read(path+'report.json'));
 const cases=JSON.parse(read(path+'cases.json'));assert.equal(report.records.length,22);assert.deepEqual(report.errors,[]);
 assert.ok(report.bodyWitnessChannels>0);
 assert.equal(report.additionalLightWitnessChannels>0,variant==='qualified');
 for(const record of report.records){
  const c=cases.find(c=>c.name===record.name);assert.ok(c);
  const negative=c.omitBody||c.omitPrepare||c.omitCharacter||c.omitFirstBody&&variant==='qualified'||c.invalidCount||c.invalidState;
  const reference=read(path+c.name+'-reference.bin'),candidate=read(path+c.name+'-candidate.bin');
  assert.equal(reference.length,91*16);assert.equal(candidate.length,91*240);
  let maxError=0,errors=0;
  for(let i=0;i<91;i++){
   if(candidate.readUInt32LE(i*240+28)!==0)errors++;
   for(let k=0;k<3;k++){
    const a=reference.readFloatLE(i*16+k*4),b=candidate.readFloatLE(i*240+k*4);
    assert.ok(Number.isFinite(a)&&Number.isFinite(b));maxError=Math.max(maxError,Math.abs(a-b));
    if(!negative)assert.equal(candidate.readUInt32LE(i*240+k*4),reference.readUInt32LE(i*16+k*4));
   }
  }
  assert.equal(maxError,record.maxError);assert.equal(errors,record.queryErrors);
  if(negative)assert.ok(errors>0);else{assert.equal(errors,0);assert.equal(maxError,0);}
 }
});
test('full-relief query pipeline and all18 native module validations have exact executed sources',()=>{
 const path='direct-shadow-body-ready-compile-20261110/',report=JSON.parse(read(path+'report.json'));
 assert.equal(report.sha256,sha(read(path+'executed.wgsl')));assert.equal(report.passed,true);
 assert.deepEqual(report.errors,[]);assert.equal(report.image,false);assert.equal(report.compileOnly,true);
 const audit='direct-shadow-queries-ready-audit-20261110/';
 const naga=JSON.parse(read('direct-shadow-query-naga-20261110.json'));assert.equal(naga.reports.length,18);
 for(const module of naga.reports){assert.equal(module.sha256,sha(read(audit+module.file)));assert.match(module.stdout,/PASS Naga; no GPU/);}
});
