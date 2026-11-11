import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {validateRocketCameraQueryCandidate} from '../tools/rocket-camera-residency-evidence.mjs';
import {validateRocketCameraPaired} from '../tools/rocket-camera-paired-evidence.mjs';

const evidence=new URL('../docs/evidence/',import.meta.url),sha=b=>createHash('sha256').update(b).digest('hex');
const manifest=JSON.parse(readFileSync(new URL('rocket-query-write-ownership-20261111/manifest.json',evidence)));
const zip=readFileSync(new URL('rocket-query-write-ownership-20261111/captures.json.gz',evidence));
assert.equal(zip.length,manifest.bytes);assert.equal(sha(zip),manifest.sha256);
const archive=JSON.parse(gunzipSync(zip,{maxOutputLength:128*1024*1024}));
assert.deepEqual(archive.parent,manifest.parent);
assert.equal(archive.parent.path,'docs/evidence/rocket-camera-residency-20261111/captures-v2.json.gz');
const parentZip=readFileSync(new URL('../'+archive.parent.path,import.meta.url));
assert.equal(sha(parentZip),archive.parent.sha256);
const parent=JSON.parse(gunzipSync(parentZip,{maxOutputLength:128*1024*1024})),cache=new Map();
function blob(ref){
  if(!cache.has(ref.sha256)){
    const item=archive.blobs[ref.sha256]??parent.blobs[ref.sha256];assert.ok(item,'Owned or authenticated parent blob');
    const bytes=Buffer.from(item.base64,'base64');assert.equal(bytes.length,item.bytes);assert.equal(sha(bytes),ref.sha256);
    cache.set(ref.sha256,bytes);
  }
  const value=cache.get(ref.sha256);assert.equal(value.length,ref.bytes);return value;
}
const file=(name,path)=>blob(archive.cases[name].files[path]);
const json=(name,path)=>JSON.parse(file(name,path));
function image(name,label){
  const bytes=PNG.sync.read(file(name,'probe/'+label+'.png')).data;
  assert.ok(bytes.equals(file(name,'probe/'+label+'.rgba')),'Independent lossless readback');return bytes;
}
function packet(name){const b=file(name,'probe/global-relief.bin');return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));}

test('actual poisoned scratch preserves baseline unlit output and bounded transition reuse',()=>{
  const name='poison',settings=json(name,'probe/input-settings.json');
  assert.equal(settings.scratchPoison,true);assert.equal(settings.headlamp,true);assert.equal(settings.lightTransitions,true);
  const progress=json(name,'probe/final-progress.json');
  assert.deepEqual(progress.poisonedScratch,[{label:'direct-tile-scratch',bytes:15728640,word:0x7fc00000}]);
  const images=Object.fromEntries(['ground','horizon','sky'].map(view=>['view-'+view,image(name,'view-'+view)]));
  const result=validateRocketCameraQueryCandidate({fixture:json(name,'probe/fixture.json'),settings,
    prepared:json(name,'probe/prepared-status.json'),owner:json(name,'owner.json'),
    packet:packet(name),report:json(name,'probe/view-sweep.json'),images});
  assert.equal(result.candidate,true);
  for(const label of Object.keys(images))assert.ok(images[label].equals(blob(parent.cases.baseline.files['probe/'+label+'.rgba'])));
  assert.ok(image(name,'light-off').equals(blob(parent.cases.baseline.files['probe/rigid-on.rgba'])));
  assert.ok(image(name,'transition-0').equals(image(name,'transition-6')),'Repeated eight-line state');
  const a=image(name,'transition-0'),b=image(name,'transition-1');let changed=0;
  for(let p=0;p<a.length;p+=4)if(a[p]!==b[p]||a[p+1]!==b[p+1]||a[p+2]!==b[p+2])changed++;
  assert.ok(changed>100,'Active lamps must have a positive RGB witness');
  assert.equal(json(name,'probe/transition-settings.json').cases.length,10);
  const baseline=JSON.parse(blob(parent.cases.baseline.files['probe/view-sweep.json']));
  const reference=baseline.states[0].gpu.slice(12).map(v=>v.gpuFrameMs).sort((a,b)=>a-b)[26];
  assert.ok(result.views.states[0].gpu.p95Ms/reference>1.05,'Sequential P95 failure is retained');
});

test('actual same-device six-state ABBAAB is image-exact but rejects lit and sky performance regressions',()=>{
  const name='paired',owner=json(name,'owner.json');assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const report=json(name,'probe/paired.json'),settings=json(name,'probe/input-settings.json'),images={};
  for(const cohort of report.cohorts)for(const state of cohort.states)images[state.image.name]=image(name,state.image.name);
  const result=validateRocketCameraPaired(report,images,settings);
  assert.equal(result.gates.imageParity,true);assert.equal(result.gates.performanceWithinFivePercent,false);
  assert.ok(result.states['ground-lit'].ratios.median>1.05);
  assert.ok(result.states['sky-lit'].ratios.p95>1.05);
  assert.equal(result.states['horizon-idle'].ratios.median,1);
  assert.ok(file(name,'probe/global-relief.bin').equals(blob(parent.cases.baseline.files['probe/global-relief.bin'])));
  const log=file(name,'stdout.log').toString();
  const devices=[...log.matchAll(/\[WebGPU session\] acquire lease=\d+ device=(\d+)/g)].map(match=>match[1]);
  assert.equal(devices.length,7);assert.deepEqual([...new Set(devices)],['1']);
});

test('both captures retain exact executed sources and empty GPU error/texture diagnostics',()=>{
  for(const ref of Object.values(archive.sources))blob(ref);
  for(const name of ['poison','paired']){
    const provenance=json(name,'probe/source-provenance.json');
    for(const row of provenance.files)assert.ok(archive.sources[row.sha256]);
    const progress=json(name,'probe/final-progress.json');assert.deepEqual(progress.errors,[]);assert.deepEqual(progress.diagnostics,[]);
  }
});
