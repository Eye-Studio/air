import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {summarizeSolarAblation} from '../tools/helpers/solar-ablation-report.mjs';
const fixture=()=>{
  const sequence=['canonical','visibility-bypass','unit-solar-transmission','unit-solar-transmission','visibility-bypass','canonical'];
  return {diagnosticOnly:true,qualityPreserving:false,defaultActivated:false,sequence,errors:[],diagnostics:[],
    cohorts:sequence.map((mode,index)=>({mode,uniforms:Array(24).fill({}),
      gpu:Array.from({length:24},(_,i)=>({gpuFrameMs:10+i,gpuPassTruncated:false,gpuPassMs:{'pro-atmosphere':index+1}}))}))};
};
test('diagnostic summary retains both raw cohort costs and explicit nonacceptance',()=>{
  const r=summarizeSolarAblation(fixture());assert.equal(r.cohorts.length,6);
  assert.equal(r.cohorts[0].frameMedianMs,21);assert.equal(r.qualityPreserving,false);
  assert.equal(r.modes[0].atmosphereMedianMs,1);
});
test('incomplete, truncated, errored and quality-labelled ablations reject',()=>{
  for(const mutate of [r=>r.qualityPreserving=true,r=>r.errors.push('GPU error'),r=>r.cohorts[0].gpu.pop(),
    r=>r.cohorts[0].mode='unit-solar-transmission',r=>r.cohorts[0].gpu[0].gpuPassTruncated=true,
    r=>delete r.cohorts[0].gpu[0].gpuPassMs['pro-atmosphere']]){
    const r=fixture();mutate(r);assert.throws(()=>summarizeSolarAblation(r));
  }
});

test('actual observed ablation retains same frame inputs and independent raw outputs',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-ablation-observed-20261113/gpu.zip',import.meta.url)));
  const json=n=>JSON.parse(Buffer.from(files[n]));
  assert.equal(json('owner.json').passed,true);
  const r=json('solar-ablation.json'),summary=summarizeSolarAblation(r);
  assert.deepEqual(summary,json('summary.json'));
  const baseline=r.cohorts[0].uniforms[0].words;
  let lastTime=-1,lastTick=-1;
  for(const c of r.cohorts){
    for(const u of c.uniforms){
      assert.equal(u.wordCount,124);
      const floats=new Float32Array(Uint32Array.from(u.words).buffer);
      assert.ok(floats[3]>lastTime&&floats[123]>lastTick);lastTime=floats[3];lastTick=floats[123];
      for(let i=0;i<124;i++)if(i!==3&&i!==123)assert.equal(u.words[i],baseline[i]);
    }
  }
  for(const c of r.cohorts.slice(0,3)){
    const bytes=files[c.image.name+'.hdr.bin'];
    assert.equal(bytes.length,3577600);assert.equal(c.hdr.bytesPerRow,6400);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),c.hdr.sha256);
  }
  assert.deepEqual(files[r.cohorts[0].image.name+'.hdr.bin'],files[r.cohorts[1].image.name+'.hdr.bin']);
  assert.notEqual(r.cohorts[0].hdr.sha256,r.cohorts[2].hdr.sha256);
  assert.equal(r.cohorts[0].hdr.sha256,r.cohorts[5].hdr.sha256);
  assert.equal(r.cohorts[1].hdr.sha256,r.cohorts[4].hdr.sha256);
  const old=unzipSync(readFileSync(new URL('../docs/evidence/solar-history-observed-view-20261113/gpu.zip',import.meta.url)));
  assert.equal(createHash('sha256').update(old['global-relief.bin']).digest('hex'),json('field-reference.json').sha256);
});
