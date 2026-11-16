import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const text=readFileSync(new URL('../docs/evidence/browser-preparation-api-20261116.json',import.meta.url),'utf8');
const d=JSON.parse(text),cache=d.deviceSession.cache,rows=cache.compilationPhases.records;

test('actual renderer receipt separates pending pipeline creation from completed validation',()=>{
  assert.equal(d.kind,'derived-renderer-preparation-only');
  assert.equal(cache.compilationPhases.dropped,0);
  const pending=rows.filter(r=>r.status==='pending');
  assert.equal(pending.length,1);
  assert.equal(pending[0].op,'createComputePipelineAsync');
  assert.equal(pending[0].stageId,'glassSolarLighting');
  assert.equal(pending[0].durationMs,null);
  assert.ok(rows.filter(r=>r.op==='getCompilationInfo').every(r=>r.status==='fulfilled'));
  assert.equal(cache.moduleRequests,rows.filter(r=>r.op==='createShaderModule').length);
  assert.equal(cache.pipelineRequests,rows.filter(r=>r.op==='createComputePipelineAsync').length);
  for(const r of rows){
    assert.equal(r.timingError,null);
    if(r.status==='fulfilled')assert.ok(Number.isFinite(r.durationMs)&&r.durationMs>=0);
  }
});

test('completed slow operation is pipeline API wait, not source validation or cache eviction',()=>{
  const pipeline=rows.find(r=>r.stageId==='glassPrepare');
  assert.equal(pipeline.op,'createComputePipelineAsync');
  assert.equal(pipeline.status,'fulfilled');
  assert.equal(pipeline.sourceChars,108542);
  assert.ok(pipeline.durationMs>97000);
  const prior=rows.filter(r=>r.id<pipeline.id&&r.op==='getCompilationInfo').at(-1);
  assert.equal(prior.sourceChars,pipeline.sourceChars);
  assert.ok(prior.durationMs<100);
  assert.equal(cache.evictions,0);assert.equal(cache.uncachedBuilds,0);
  assert.equal(cache.peakActiveBuilds,1);assert.equal(cache.rejectedBuilds,0);
  const stage=d.preparation.stages.find(r=>r.id==='glassSolarLighting');
  assert.equal(stage.state,'preparing');assert.equal(stage.finishedAt,null);
  assert.equal(stage.preparationMs,null);
});

test('derived publication excludes page URL, settings, assets and machine paths',()=>{
  assert.deepEqual(Object.keys(d),['kind','notes','deviceSession','core','preparation']);
  assert.doesNotMatch(text,/https?:|localhost|192\.168\.|C:\\|uiControls|encodedView|assets/);
});
