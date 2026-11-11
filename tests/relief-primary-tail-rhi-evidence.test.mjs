import test from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
import {createHash} from 'node:crypto';
import {loadAuthenticatedCapture} from './helpers/authenticated-capture.mjs';
import {verifyPrimaryTailRhiEvidence} from '../tools/relief-primary-tail-rhi-evidence.mjs';
const c=loadAuthenticatedCapture('docs/evidence/relief-primary-tail-rhi-20261111');
const file=p=>c.file('reference',p),json=p=>c.json('reference',p);
test('full real-RHI tail output matches completed reference and repeat, with bounded completed queues',()=>{
  const result=verifyPrimaryTailRhiEvidence(file,json);
  assert.equal(result.fullFrameExact,true);assert.equal(result.completedQueues,true);
  assert.equal(result.performanceQualified,false);assert.equal(result.browserFpsQualified,false);
  assert.equal(c.archive.promotion.approved,false);
  assert.equal(c.json('selectorFailure','owner.json').code,1);
  assert.match(c.file('selectorFailure','stderr.log').toString(),/Unknown stage module dependency: atomicAdd/);
  assert.equal(c.json('integrated','owner.json').code,0);
  assert.ok(result.comparisons.find(v=>v.name==='horizon').candidate.medianMs>8);
});
test('claimed success cannot hide invalid pending/overflow queue, GPU error, missing samples or missing continuation witness',()=>{
  for(const mutate of [
    (p,v)=>{if(p==='probe/input-settings.json')v.primaryTailTimings=true;},
    (p,v)=>{if(p==='probe/tail-view-horizon.json')v.header.pending=1;},
    (p,v)=>{if(p==='probe/tail-view-horizon.json')v.header.overflow=1;},
    (p,v)=>{if(p==='probe/tail-view-horizon.json')v.header.count=0;},
    (p,v)=>{if(p==='probe/final-progress.json')v.errors=['bad GPU'];},
    (p,v)=>{if(p==='probe/view-sweep.json')v.states[1].gpu.pop();},
    (p,v)=>{if(p==='probe/view-sweep.json')v.states[1].gpu[0].gpuFrameMs=NaN;},
  ])assert.throws(()=>verifyPrimaryTailRhiEvidence(file,p=>{const v=json(p);mutate(p,v);return v;}));
});
test('rehashing changed reference pixels cannot bypass exact-image gate',()=>{
  const path='probe/reference-horizon.png',png=PNG.sync.read(file(path));png.data[0]^=1;
  const changed=PNG.sync.write(png),hash=createHash('sha256').update(png.data).digest('hex');
  assert.throws(()=>verifyPrimaryTailRhiEvidence(p=>p===path?changed:file(p),p=>{
    const v=json(p);if(p==='probe/tail-comparison-horizon.json'){v.referenceSha256=hash;v.exactReference=true;}return v;
  }),/differs from completed scalar/);
});
test('single preparation preserves actual WGSL and exact full frames but does not establish a cost gain',()=>{
  const optimized=loadAuthenticatedCapture('docs/evidence/relief-primary-tail-single-20261111');
  const result=verifyPrimaryTailRhiEvidence(p=>optimized.file('optimized',p),p=>optimized.json('optimized',p));
  assert.equal(result.fullFrameExact,true);assert.equal(result.performanceQualified,false);
  for(const kind of ['seed','prepare','advance','finish'])assert.ok(
    optimized.file('optimized','probe/tail-'+kind+'.wgsl').equals(c.file('reference','probe/tail-'+kind+'.wgsl')));
  for(const name of ['ground','horizon','sky'])assert.ok(
    optimized.file('optimized','probe/view-'+name+'.png').equals(c.file('reference','probe/view-'+name+'.png')));
  const horizon=result.comparisons.find(x=>x.name==='horizon');
  assert.ok(horizon.candidate.medianMs>horizon.reference.medianMs,'Retain observed cost regression, not a speedup claim');
});
