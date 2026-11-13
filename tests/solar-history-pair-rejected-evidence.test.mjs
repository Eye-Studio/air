import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';

test('paired terrain run retains exact static HDR but rejects four moving resets',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-pair-rejected-20261113/gpu.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['solar-history-pair.json']));
  assert.deepEqual(report.sequence,['canonical','candidate','candidate','canonical','canonical','candidate']);
  assert.equal(report.measuredFrames,24);assert.equal(report.warmFrames,12);
  assert.equal(Buffer.from(files['global-relief.bin']).readFloatLE(0),4);
  const baseline=files['solar-pair-0-canonical.hdr.bin'];
  for(const cohort of report.cohorts){
    assert.equal(cohort.gpu.length,24);
    for(const sample of cohort.gpu){
      assert.equal(sample.gpuPassTruncated,false);
      assert.ok(Object.hasOwn(sample.gpuPassMs,cohort.role==='candidate'?'atmosphere-solar-history':'pro-atmosphere'));
    }
    const sorted=cohort.gpu.map(s=>s.gpuFrameMs).sort((a,b)=>a-b);
    assert.equal(cohort.summary.medianMs,sorted[11]);assert.equal(cohort.summary.p95Ms,sorted[22]);
    assert.deepEqual(files[cohort.image.name+'.hdr.bin'],baseline);
    // This older run lacked per-measured-frame history receipts; no inference of convergence.
    assert.equal(cohort.tokens,undefined);assert.equal(cohort.uniforms,undefined);
  }
  assert.equal(report.staticQualityPassed,true);assert.equal(report.movingQualityPassed,false);
  assert.equal(report.performanceAccepted,false);assert.equal(report.defaultActivated,false);
  assert.equal(report.moving.length,4);
  for(const move of report.moving){
    assert.deepEqual(move.token,{phase:0,reset:true,reuse:false});
    const analysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,
      baseline:files[`solar-moving-${move.step}-canonical.hdr.bin`],candidate:files[`solar-moving-${move.step}-candidate.hdr.bin`]});
    assert.deepEqual(analysis,move.analysis);assert.equal(analysis.status,'FAIL');
    assert.deepEqual(analysis.policy,{absolute:.0001,relative:.01,darkFloor:.01});
  }
});
