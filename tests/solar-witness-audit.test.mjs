import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildSolarWitnessAudit} from '../tools/solar-witness-audit-gpu.mjs';
const {archive,blob}=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-budget-20261111/',import.meta.url),[
  ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
]);
const source=blob(archive.cases['full-frame-abbaab'].files['probe/budget-candidate-atmosphere.wgsl']).toString();
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const layout=(binding,type)=>({binding,visibility:4,buffer:{type,minBindingSize:512}});
const groups=[{entries:[layout(0,'uniform'),layout(16,'read-only-storage'),layout(18,'read-only-storage')]},{entries:[]},{entries:[]}];

test('solar diagnostic preserves canonical field and primary root, records biased retained queries only',()=>{
  const p=buildSolarWitnessAudit(source,selector,groups);
  assert.equal(p.count,4096);assert.equal(p.slots,49152);
  assert.equal(selector.functionRange(p.producer.code,'intersectGlobalReliefDistance').text,
    selector.functionRange(source,'intersectGlobalReliefDistance').text);
  assert.equal(selector.functionRange(p.query.code,'globalReliefField').text,selector.functionRange(source,'globalReliefField').text);
  assert.match(p.producer.code,/recordSolarAudit\(samplePos \+ sunUp \* SURFACE_RAY_BIAS, sunDir\)/);
  assert.match(p.query.code,/!terrainAtlasActive\(\)&&!terrainPatchPayloadOkAt\(0\)/);
  assert.match(p.query.code,/let stepLimit = 32768;/);assert.match(p.query.code,/engineering margin, NOT an F32 certificate/);
  assert.equal(p.query.bindGroups.flatMap(g=>g.entries).length,6);
  for(const options of [{rows:0},{rows:21},{firstRow:-1},{firstRow:319,rows:8}])assert.throws(()=>buildSolarWitnessAudit(source,selector,groups,options));
  assert.throws(()=>buildSolarWitnessAudit(source.replace('samplePos + sunUp * SURFACE_RAY_BIAS','samplePos'),selector,groups));
});
test('both actual recorded-source diagnostic modules validate before dispatch',{skip:!process.env.AIR_WGSL_VALIDATOR},()=>{
  const p=buildSolarWitnessAudit(source,selector,groups);
  for(const module of [p.producer,p.query]){
    const r=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:module.code,encoding:'utf8',timeout:30000});
    assert.equal(r.status,0,r.stderr||r.stdout||String(r.error));
  }
});

test('retained actual raw rays authenticate zero useful witnesses and completed owner',()=>{
  const bytes=readFileSync(new URL('../docs/evidence/solar-witness-audit-20261111/capture.json.gz',import.meta.url));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(bytes),'2f11b0315a7dc6382c0ec96d1d6772f66c38d150201873fc35f12ec6565254d7');
  const capture=JSON.parse(gunzipSync(bytes));
  assert.equal(Object.keys(capture.files).length,21);
  const file=name=>{const key=capture.files[name],data=Buffer.from(capture.blobs[key],'base64');assert.equal(sha(data),key);return data;};
  for(const name of Object.keys(capture.files))file(name);
  const owner=JSON.parse(file('owner.json')),report=JSON.parse(file('probe/report.json'));
  assert.equal(owner.pid,24672);assert.equal(owner.code,0);assert.equal(owner.passed,true);
  assert.equal(owner.deadlineExpired,false);assert.equal(report.candidateQualified,false);
  assert.equal(sha(file('probe/relief.bin')),report.fieldSha256);
  assert.equal(sha(file('probe/source-atmosphere.wgsl')),report.sourceSha256);
  const counts=file('probe/counts.bin'),results=file('probe/results.bin'),rays=file('probe/rays.bin');
  assert.equal(counts.length,4096*4);assert.equal(results.length,4096*12*32);assert.equal(rays.length,results.length);
  const stats={active:0,weak:0,strong:0,strongBaselineMiss:0,strongExtendedMiss:0,baselineExhausted:0,maximumDepth:0};
  for(let i=0;i<4096*12;i++){
    const count=counts.readUInt32LE(Math.floor(i/12)*4);assert.ok(count<=12);
    const p=i*32,v=Array.from({length:8},(_,c)=>results.readFloatLE(p+c*4));assert.ok(v.every(Number.isFinite));
    if(i%12>=count){assert.equal(v[7],-1);continue;}
    assert.equal(v[7],1);stats.active++;stats.weak+=Number(v[1]<-.5);
    const strong=v[1]<-v[4];stats.strong+=Number(strong);stats.strongBaselineMiss+=Number(strong&&v[0]<=0);
    stats.strongExtendedMiss+=Number(strong&&v[2]<=0);stats.baselineExhausted+=Number(v[5]>=1024);
    stats.maximumDepth=Math.max(stats.maximumDepth,-v[1]);
  }
  assert.deepEqual(stats,report.stats);assert.equal(stats.active,35759);assert.equal(stats.strong,0);
  assert.deepEqual(report.errors,[]);assert.equal(report.lifecycle.allocated,report.lifecycle.destroyed);
  for(const key of ['validationPopped','queueCompleted','deviceDestroyed'])assert.equal(report.lifecycle[key],true);
});
