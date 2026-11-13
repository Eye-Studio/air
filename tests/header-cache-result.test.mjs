import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import {evaluateHeaderCacheResult} from '../tools/helpers/header-cache-result.mjs';
const fixture=()=>({headerCache:true,defaultActivated:false,errors:[],diagnostics:[],
  analyses:Array.from({length:6},()=>({status:'PASS'})),moving:Array.from({length:4},()=>({status:'PASS'})),
  cohorts:['canonical','header-cache','header-cache','canonical','canonical','header-cache'].map(mode=>({mode,
    uniforms:Array(24).fill({}),gpu:Array.from({length:24},()=>({gpuFrameMs:mode==='canonical'?10:8,
      gpuPassTruncated:false,gpuPassMs:{'pro-atmosphere':1}}))}))});
test('recorded gate separates image quality and useful speed without production acceptance',()=>{
  const r=evaluateHeaderCacheResult(fixture());assert.equal(r.workloadGatePassed,true);
  assert.equal(r.productionAccepted,false);assert.equal(r.candidateMedianMs,8);
  const noGain=fixture();for(const c of noGain.cohorts)for(const s of c.gpu)s.gpuFrameMs=10;
  const n=evaluateHeaderCacheResult(noGain);assert.equal(n.qualityPassed,true);assert.equal(n.workloadGatePassed,false);
});
test('bad images, tails and missing observations cannot pass',()=>{
  const image=fixture();image.moving[0].status='FAIL';assert.equal(evaluateHeaderCacheResult(image).workloadGatePassed,false);
  const tail=fixture();tail.cohorts[1].gpu[23].gpuFrameMs=100;tail.cohorts[1].gpu[22].gpuFrameMs=100;
  assert.equal(evaluateHeaderCacheResult(tail).workloadGatePassed,false);
  for(const mutate of [r=>r.cohorts[0].gpu.pop(),r=>r.cohorts[1].mode='canonical',r=>r.errors.push('GPU'),
    r=>r.cohorts[0].gpu[0].gpuPassTruncated=true,r=>r.moving.pop()]){
    const r=fixture();mutate(r);assert.throws(()=>evaluateHeaderCacheResult(r));
  }
});

test('actual cache preserves HDR but fails useful-speed gate',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-header-cache-observed-20261113/gpu.zip',import.meta.url)));
  const json=n=>JSON.parse(Buffer.from(files[n]));
  assert.equal(json('owner.json').passed,true);
  const r=json('solar-ablation.json'),result=evaluateHeaderCacheResult(r);
  assert.deepEqual(result,json('result.json'));assert.equal(result.workloadGatePassed,false);
  assert.equal(result.canonicalMedianMs,59.703296);assert.equal(result.candidateMedianMs,59.113472);
  const baseline=files[r.cohorts[0].image.name+'.hdr.bin'];
  for(const c of r.cohorts){
    const a=analyzeHdrPair({width:788,height:559,bytesPerRow:6400,baseline,candidate:files[c.image.name+'.hdr.bin']});
    assert.deepEqual(a,r.analyses[c.index]);assert.equal(a.absolute.max,0);
  }
  for(let step=0;step<4;step++){
    const a=analyzeHdrPair({width:788,height:559,bytesPerRow:6400,
      baseline:files[`header-moving-${step}-canonical.hdr.bin`],candidate:files[`header-moving-${step}-candidate.hdr.bin`]});
    assert.deepEqual(a,r.moving[step]);assert.equal(a.absolute.max,0);
  }
  assert.equal(Buffer.from(files['source-relief-header-invocation-cache.mjs']).toString(),
    readFileSync(new URL('../shaders/webgpu/relief-header-invocation-cache.mjs',import.meta.url),'utf8'));
});
