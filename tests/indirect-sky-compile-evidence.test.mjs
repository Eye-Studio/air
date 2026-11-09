import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

test('full consumer cap remains failed evidence, not dispatch or visual acceptance', async()=>{
  const root=new URL('../docs/evidence/point-sky-controller-cap-20261109/',import.meta.url);
  const index=JSON.parse(await readFile(new URL('index.json',root)));
  for(const [name,pin] of Object.entries(index.files)) {
    const bytes=await readFile(new URL(name,root));
    assert.equal(bytes.length,pin.bytes,name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
  }
  const receipt=JSON.parse(await readFile(new URL('process-receipt.json',root)));
  assert.equal(receipt.wrapperExitCode,1);
  assert.equal(receipt.consumerDispatchOccurred,false);
  assert.equal(receipt.consumerPreparationCompleted,false);
  assert.equal(receipt.completedUniquePipelines,4);
  const progress=JSON.parse(await readFile(new URL('progress.json',root)));
  assert.equal(progress.stage,'point-sky-indirect');
});

test('six-stage driver result records remaining pipeline bottleneck without claiming fast startup',async()=>{
  const root=new URL('../docs/evidence/indirect-sky-six-stage-20261109/',import.meta.url);
  const index=JSON.parse(await readFile(new URL('index.json',root)));
  for(const [name,pin] of Object.entries(index.files)) {
    const bytes=await readFile(new URL(name,root));
    assert.equal(bytes.length,pin.bytes,name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
  }
  const report=JSON.parse(await readFile(new URL('report.json',root)));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  const classify=report.records.find(r=>r.id==='classify');
  assert.ok(classify.pipelineMs>80000);
  assert.ok(classify.moduleMs<100);
  assert.equal(report.records.find(r=>r.id==='sunRoot').reuses,'viewRoot');
  const receipt=JSON.parse(await readFile(new URL('process-receipt.json',root)));
  assert.equal(receipt.startupAccepted,false);assert.equal(receipt.dispatchOccurred,false);
});

test('seven-stage classifier is small but slow trace pipeline still rejects fast startup',async()=>{
  const root=new URL('../docs/evidence/indirect-sky-seven-stage-20261109/',import.meta.url);
  const index=JSON.parse(await readFile(new URL('index.json',root)));
  for(const [name,pin] of Object.entries(index.files)) {
    const bytes=await readFile(new URL(name,root));
    assert.equal(bytes.length,pin.bytes,name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
  }
  const report=JSON.parse(await readFile(new URL('report.json',root)));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.ok(report.records.find(r=>r.id==='classify').totalMs<100);
  assert.ok(report.records.find(r=>r.id==='traceLane').pipelineMs>80000);
  const receipt=JSON.parse(await readFile(new URL('process-receipt.json',root)));
  assert.equal(receipt.startupAccepted,false);assert.equal(receipt.dispatchOccurred,false);
});

test('ten-stage corrected smoke preserves failures and qualifies only sky liveness, omission and noGI',async()=>{
  const base=new URL('../docs/evidence/',import.meta.url);
  const roots=['indirect-sky-ten-stage-initial-20261109/','indirect-sky-ten-stage-20261109/'].map(p=>new URL(p,base));
  for(const root of roots) {
    const index=JSON.parse(await readFile(new URL('index.json',root)));
    for(const [name,pin] of Object.entries(index.files)) {
      const bytes=await readFile(new URL(name,root));
      assert.equal(bytes.length,pin.bytes,name);
      assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
    }
  }
  const initial=JSON.parse(await readFile(new URL('process-receipt.json',roots[0])));
  assert.equal(initial.smokePassed,false);assert.equal(initial.childExitCode,1);
  const bad=JSON.parse(await readFile(new URL('smoke-active.json',roots[0])));
  assert.deepEqual(bad.output,[0,0,0,0]);
  const report=JSON.parse(await readFile(new URL('report.json',roots[1])));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.smoke.passed,true);
  assert.equal(report.records.length,10);
  const before=JSON.parse(await readFile(new URL('completed.json',roots[0])));
  assert.deepEqual(report.records.map(r=>[r.id,r.sha256]),before.map(r=>[r.id,r.sha256]),'Host fixture repair must not change WGSL');
  const [active,missing,off]=report.smoke.results;
  assert.ok(active.output.every(Number.isFinite));assert.equal(active.output[3],7.25);
  assert.ok(active.output.slice(0,3).reduce((a,b)=>a+b,0)>1e-5);
  assert.equal(active.lanes.filter(l=>l.meta[1]===1 && l.meta[2]===0).length,2);
  const hits=active.lanes.filter(l=>l.meta[1]===0 && l.meta[2]===1);
  assert.equal(hits.length,2);
  const frame=JSON.parse(await readFile(new URL('smoke-frame.json',roots[1])));
  for(const hit of hits) {
    assert.ok(hit.hitNormalT[3]>0);assert.equal(hit.hitColorEmission[3],0);
    const sunDiff=hit.hitNormalT.slice(0,3).reduce((sum,v,i)=>sum+v*frame[40+i],0);
    assert.ok(sunDiff<=.0001,'These hits do not qualify the lit-hit root path');
    assert.deepEqual(hit.radiance,[0,0,0,1]);
  }
  assert.deepEqual(missing.output,['NaN','NaN','NaN','NaN']);
  assert.deepEqual(off.output,[.5,.5,.5,7.25]);
  for(const mode of ['active','missing-sun-root','no-gi']) {
    const scope=JSON.parse(await readFile(new URL('smoke-'+mode+'-validation.json',roots[1])));
    assert.equal(scope.message,null);
  }
  const receipt=JSON.parse(await readFile(new URL('process-receipt.json',roots[1])));
  assert.equal(receipt.gameActivated,false);assert.equal(receipt.coldCompilationQualified,false);
});
