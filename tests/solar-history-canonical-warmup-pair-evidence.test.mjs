import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import {solarHistoryHistoricalBridgePins as bridgePins} from './helpers/solar-history-historical-source-pins.mjs';

test('canonical warmup preserves static and reset HDR with measured reuse receipts',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-canonical-warmup-pair-20261113/gpu.zip',import.meta.url)));
  const json=name=>JSON.parse(Buffer.from(files[name]));
  assert.equal(json('owner.json').passed,true);
  const report=json('solar-history-pair.json');
  assert.equal(report.staticQualityPassed,true);assert.equal(report.movingQualityPassed,true);
  assert.equal(report.defaultActivated,false);assert.equal(report.performanceAccepted,false);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  assert.deepEqual(report.sequence,['canonical','candidate','candidate','canonical','canonical','candidate']);
  const baseline=files['solar-pair-0-canonical.hdr.bin'];let reused=0;
  for(const cohort of report.cohorts){
    assert.equal(cohort.gpu.length,24);assert.equal(cohort.uniforms.length,24);
    assert.equal(cohort.tokens.length,cohort.role==='candidate'?24:0);
    for(const token of cohort.tokens){assert.deepEqual(token,{phase:11,reset:false,reuse:true});reused++;}
    for(const snapshot of cohort.uniforms){
      assert.equal(snapshot.wordCount,124);assert.equal(snapshot.words.length,124);
      assert.equal(snapshot.words[123],0);assert.equal(snapshot.words[21],1065353216);
      assert.deepEqual(snapshot.words,cohort.uniforms[0].words);
    }
    for(const sample of cohort.gpu){
      assert.equal(sample.gpuPassTruncated,false);
      assert.ok(Object.hasOwn(sample.gpuPassMs,cohort.role==='candidate'?'atmosphere-solar-history':'pro-atmosphere'));
    }
    const sorted=cohort.gpu.map(s=>s.gpuFrameMs).sort((a,b)=>a-b);
    assert.equal(cohort.summary.medianMs,sorted[11]);assert.equal(cohort.summary.p95Ms,sorted[22]);
    assert.deepEqual(files[cohort.image.name+'.hdr.bin'],baseline);
  }
  assert.equal(reused,72);assert.equal(report.moving.length,4);
  for(const move of report.moving){
    assert.deepEqual(move.token,{phase:0,reset:true,reuse:false});
    const actual=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,
      baseline:files[`solar-moving-${move.step}-canonical.hdr.bin`],candidate:files[`solar-moving-${move.step}-candidate.hdr.bin`]});
    assert.deepEqual(actual,move.analysis);assert.equal(actual.status,'PASS');assert.equal(actual.absolute.max,0);
  }
  const reference=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-pair-rejected-20261113/gpu.zip',import.meta.url)));
  const shared=json('shared-field.json'),field=reference[shared.entry];
  assert.equal(shared.archive,'../solar-history-pair-rejected-20261113/gpu.zip');
  assert.equal(field.length,shared.bytes);assert.equal(createHash('sha256').update(field).digest('hex'),shared.sha256);
  assert.equal(Buffer.from(field).readFloatLE(0),4);
  const provenance=json('source-provenance.json');
  for(const path of ['env/browser/modules.mjs','rhi/atmosphere-solar-history-dispatch.mjs','rhi/atmosphere-solar-history-pass.mjs',
    'rhi/solar-cycle-history.mjs','rhi/webgpu-frame-targets.js','rhi/webgpu-pro-pipelines.js','rhi/webgpu.js','shaders/webgpu/atmosphere-solar-history.mjs']){
    const source=files['source-'+path.replaceAll('/','__')];
    assert.equal(createHash('sha256').update(source).digest('hex'),provenance.files.find(f=>f.relativePath===path).sha256);
    if(bridgePins[path])assert.equal(createHash('sha256').update(source).digest('hex'),bridgePins[path]);
    else assert.equal(Buffer.from(source).toString().replaceAll('\r\n','\n'),readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
  }
});
