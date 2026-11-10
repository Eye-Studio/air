import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {compareRocketLocalQueryFrames} from '../tools/rocket-local-query-comparison.mjs';

const base=new URL('../docs/evidence/rocket-local-query-20261111/',import.meta.url);
const packed=readFileSync(new URL('captures.json.gz',base));
const archive=JSON.parse(gunzipSync(packed));
const sha=b=>createHash('sha256').update(b).digest('hex');
function load(name){
  const r=archive.runs[name],file=p=>Buffer.from(archive.blobs[r.files[p]],'base64'),json=p=>JSON.parse(file(p));
  const evidence={owner:json('owner.json'),report:json('probe/report.json'),prepared:json('probe/prepared-status.json'),
    timings:json('probe/timings.json'),witness:json('probe/witness.json'),stderr:file('stderr.log').toString()};
  return {evidence,settings:json('probe/input-settings.json'),fixture:json('probe/fixture.json'),
    relief:file('probe/global-relief.bin'),stdout:file('stdout.log').toString(),
    transitions:r.files['probe/transition-settings.json']?json('probe/transition-settings.json'):undefined,
    images:Object.fromEntries(evidence.witness.images.map(x=>[x.name,PNG.sync.read(file('probe/'+x.name+'.png')).data]))};
}
test('retained source/data blobs are authenticated and performance rejection remains explicit',()=>{
  const m=JSON.parse(readFileSync(new URL('manifest.json',base)));
  assert.equal(packed.length,m.bytes);assert.equal(sha(packed),m.sha256);
  for(const [hash,b64]of Object.entries(archive.blobs))assert.equal(sha(Buffer.from(b64,'base64')),hash);
  for(const r of Object.values(archive.runs))for(const hash of [...Object.values(r.files),...Object.values(r.sources)])assert.ok(Object.hasOwn(archive.blobs,hash));
  assert.equal(archive.promotion.approved,false);
  assert.notEqual(archive.promotion.finalCandidate,archive.promotion.gpuCaptureRevision);
});
test('static and active-count variants preserve real pictures but fail the performance gate',()=>{
  const a=compareRocketLocalQueryFrames(load('reference'),load('fixed'));
  const b=compareRocketLocalQueryFrames(load('reference'),load('active'));
  assert.ok(a.fullFrameMedianRatio>1.6);
  assert.equal(a.performanceWithinFivePercent,false);assert.equal(b.performanceWithinFivePercent,false);
  assert.equal(a.threeSampleCoverage,false);
});
test('full-view light transitions match canonical pixels but do not qualify missing modes or P95',()=>{
  const a=load('transitionReference'),b=load('transitionCandidate');
  const r=compareRocketLocalQueryFrames(a,b);
  assert.equal(r.baseline.gpu.medianMs,12.910592);assert.equal(r.tested.gpu.medianMs,13.041664);
  assert.equal(r.tested.gpu.p95Ms,14.811136);assert.equal(r.performanceWithinFivePercent,false);
  assert.equal(r.threeSampleCoverage,false);
  assert.ok(a.images['transition-0'].equals(a.images['transition-6']));
});
test('a rehashed wrong transition image and absent compiled query stage cannot qualify',()=>{
  const a=load('transitionReference'),b=load('transitionCandidate');
  b.images['transition-3'].fill(0);
  b.evidence.witness.images.find(x=>x.name==='transition-3').sha256=sha(b.images['transition-3']);
  assert.throws(()=>compareRocketLocalQueryFrames(a,b),/Transition 3/);
  const c=load('transitionCandidate');c.stdout=c.stdout.replace('ready directShadowBody ','omitted directShadowBody ');
  assert.throws(()=>compareRocketLocalQueryFrames(a,c),/Actual query pipeline/);
});

test('repeated identical renderer asset loads preserve identity, changed bytes do not',()=>{
  const a=load('transitionReference'),b=load('transitionCandidate');
  b.evidence.report.assets.push(...structuredClone(b.evidence.report.assets));
  assert.equal(compareRocketLocalQueryFrames(a,b).passed,true);
  b.evidence.report.assets.push({...b.evidence.report.assets[0],sha256:'0'.repeat(64)});
  assert.throws(()=>compareRocketLocalQueryFrames(a,b),/Same actual image\/mesh inputs/);
});
