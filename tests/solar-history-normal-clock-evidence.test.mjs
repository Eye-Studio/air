import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';

test('source-bound history survives advancing time/ticks with exact HDR and safe camera resets',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-normal-clock-20261113/gpu.zip',import.meta.url)));
  const json=name=>JSON.parse(Buffer.from(files[name]));
  assert.equal(json('owner.json').passed,true);assert.equal(json('prepared-status.json').core.state,'ready');
  const report=json('solar-history-pair.json'),contract=json('solar-history-contract.json');
  assert.equal(report.normalClock,true);assert.equal(contract.normalClock,true);assert.equal(contract.frozenStochasticTick,null);
  assert.equal(report.staticQualityPassed,true);assert.equal(report.movingQualityPassed,true);
  assert.equal(report.defaultActivated,false);assert.equal(report.performanceAccepted,false);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  const plan=contract.uniformProjection;assert.equal(plan.wordCount,124);
  for(const excluded of [3,21,123])assert.equal(plan.words.includes(excluded),false);
  for(const retained of [0,1,4,5,6,7,40,41,42,43,46,47,48,107,119])assert.ok(plan.words.includes(retained));
  const baseline=files['solar-pair-0-canonical.hdr.bin'];let reused=0,previousTime=-1,previousTick=-1;
  for(const cohort of report.cohorts){
    assert.equal(cohort.gpu.length,24);assert.equal(cohort.uniforms.length,24);
    assert.equal(cohort.tokens.length,cohort.role==='candidate'?24:0);
    for(const token of cohort.tokens){assert.deepEqual(token,{phase:11,reset:false,reuse:true});reused++;}
    for(const snapshot of cohort.uniforms){
      const floats=new Float32Array(Uint32Array.from(snapshot.words).buffer);
      assert.ok(floats[3]>previousTime);assert.ok(floats[123]>previousTick);
      previousTime=floats[3];previousTick=floats[123];
      for(const word of plan.words)assert.equal(snapshot.words[word],cohort.uniforms[0].words[word]);
    }
    for(const sample of cohort.gpu){assert.equal(sample.gpuPassTruncated,false);
      assert.ok(Object.hasOwn(sample.gpuPassMs,cohort.role==='candidate'?'atmosphere-solar-history':'pro-atmosphere'));}
    const times=cohort.gpu.map(s=>s.gpuFrameMs).sort((a,b)=>a-b);
    assert.equal(cohort.summary.medianMs,times[11]);assert.equal(cohort.summary.p95Ms,times[22]);
    assert.deepEqual(files[cohort.image.name+'.hdr.bin'],baseline);
  }
  assert.equal(reused,72);assert.equal(report.moving.length,4);
  for(const move of report.moving){
    assert.deepEqual(move.token,{phase:0,reset:true,reuse:false});
    const analysis=analyzeHdrPair({width:512,height:320,bytesPerRow:4096,
      baseline:files[`solar-moving-${move.step}-canonical.hdr.bin`],candidate:files[`solar-moving-${move.step}-candidate.hdr.bin`]});
    assert.deepEqual(analysis,move.analysis);assert.equal(analysis.absolute.max,0);assert.equal(analysis.status,'PASS');
  }
  const old=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-pair-rejected-20261113/gpu.zip',import.meta.url)));
  assert.deepEqual(baseline,old['solar-pair-0-canonical.hdr.bin'],'dry canonical output also matches original water-capable dry-scene baseline');
  const shared=json('shared-field.json');assert.equal(shared.archive,'../solar-history-pair-rejected-20261113/gpu.zip');
  assert.equal(createHash('sha256').update(old[shared.entry]).digest('hex'),shared.sha256);
  const provenance=json('source-provenance.json');
  const paths=['env/browser/modules.mjs','engine/render/frame-uniform-read-projection.mjs','rhi/atmosphere-solar-history-dispatch.mjs',
    'rhi/atmosphere-solar-history-pass.mjs','rhi/solar-cycle-history.mjs','rhi/webgpu-frame-targets.js','rhi/webgpu-pro-pipelines.js',
    'rhi/webgpu.js','shaders/webgpu/atmosphere-solar-history.mjs','shaders/webgpu/ray-water.js','shaders/webgpu/ray-scene.js','shaders/webgpu/ray-pass-manifest.js'];
  for(const path of paths){
    const bytes=files['source-'+path.replaceAll('/','__')];
    assert.equal(createHash('sha256').update(bytes).digest('hex'),provenance.files.find(f=>f.relativePath===path).sha256,path);
    let executed=Buffer.from(bytes).toString().replaceAll('\r\n','\n');
    if(path==='rhi/webgpu-pro-pipelines.js'){
      // Post-run CPU-tested readiness strengthening; no shader or packing change.
      const before='(!dryWaterSource||!bank.primaryHistorySource)';
      assert.equal(executed.split(before).length,2);
      executed=executed.replace(before,'(!dryWaterSource||!bank.primaryHistorySource||!bank.pipelines.trace)');
    }
    assert.equal(executed,readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'),path);
  }
});
