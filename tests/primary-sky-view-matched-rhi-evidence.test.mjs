import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
const summarize=values=>{const a=[...values].sort((x,y)=>x-y);return{calls:a.length,
  medianMs:a[Math.ceil(a.length*.5)-1],p95Ms:a[Math.ceil(a.length*.95)-1],totalMs:values.reduce((s,v)=>s+v,0)};};
test('matched same-RHI sky matrix preserves18images and recomputes all warm cost gates',async()=>{
  const zip=await readFile(new URL('../docs/evidence/primary-sky-view-matched-rhi-20261116.zip',import.meta.url));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(zip),'dcc2773530d3981f0720e6216150de87866ef63a817dcbdf88767adce5e76e9d');
  const files=unzipSync(zip),root='primary-sky-view-matched-rhi-20261116/';
  const b=p=>Buffer.from(files[root+p]),json=p=>JSON.parse(b(p));
  assert.equal(json('owner.json').passed,true);
  const report=json('probe/report.json');
  assert.equal(report.passed,true);assert.equal(report.performanceAccepted,true);assert.equal(report.ordinaryAccepted,false);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  assert.deepEqual(report.order,['canonical','candidate','candidate','canonical','canonical','candidate']);
  assert.equal(report.cohorts.length,18);assert.equal(report.warmFramesPerCohort,8);assert.equal(report.measuredFramesPerCohort,32);
  assert.equal(b('probe/global-relief.bin').readFloatLE(0),3);
  for(const state of ['ground','sky','sky-opposite-sun']){
    const rows=report.cohorts.filter(c=>c.state===state);assert.equal(rows.length,6);
    const reference=b('probe/'+rows[0].image.name+'.rgba');assert.equal(reference.length,1024*640*4);
    for(const[index,row]of rows.entries()){
      assert.equal(row.index,index);assert.equal(row.role,report.order[index]);
      const image=b('probe/'+row.image.name+'.rgba');assert.deepEqual(image,reference);assert.equal(sha(image),row.image.sha256);
      assert.equal(row.gpu.length,32);assert.equal(row.cpu.length,32);assert.equal(row.counters.length,32);
      assert.ok(row.gpu.every(x=>Number.isFinite(x.gpuFrameMs)&&x.gpuFrameMs>0));
      assert.ok(row.counters.every(x=>x.buffers===0&&x.textures===0&&x.writeTextureCalls===0));
    }
    const timing=role=>summarize(rows.filter(c=>c.role===role).flatMap(c=>c.gpu.map(x=>x.gpuFrameMs)));
    const canonical=timing('canonical'),candidate=timing('candidate');assert.equal(canonical.calls,96);
    const recorded=report.summaries.find(x=>x.state===state);
    assert.deepEqual(recorded.canonical,canonical);assert.deepEqual(recorded.candidate,candidate);
    assert.ok(candidate.medianMs<=canonical.medianMs*1.05);assert.ok(candidate.p95Ms<=canonical.p95Ms*1.05);
    assert.ok(candidate.medianMs<canonical.medianMs);
  }
  const receipt=json('probe/sky-pair-receipt.json');assert.equal(receipt.state,'ready');
  assert.deepEqual(receipt.statistics,{suppressedProducer:360,swappedConsumer:1440,actualProducer:360});
  assert.match(receipt.timing.suppressedProducerPerPassTimestamps,/INADMISSIBLE/);
  for(const pin of Object.values(receipt.sources)){
    const source=b('probe/'+pin.file);assert.equal(source.length,pin.bytes);assert.equal(sha(source),pin.sha256);
  }
  const provenance=json('probe/source-provenance.json');
  for(const path of ['rhi/webgpu.js','rhi/webgpu-pro-pipelines.js','rhi/primary-sky-view-owner.mjs','shaders/webgpu/primary-sky-view-split.mjs'])
    assert.equal(sha(b('probe/source-sky-view-pair/'+path.replaceAll('/','__'))),provenance.files.find(x=>x.relativePath===path)?.sha256);
});
