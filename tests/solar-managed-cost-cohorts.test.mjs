import test from 'node:test';
import assert from 'node:assert/strict';
import {runSolarManagedCostCohorts} from '../tools/helpers/solar-managed-cost-cohorts.mjs';

function fixture(bad=false){
 const gpuSamples=[],cpuSamples=[],tokens=[],roles=[];let role,phase=0;
 return {roles,options:{gpuSamples,cpuSamples,tokens,select:r=>{role=r;roles.push(r);},
  draw:async record=>{
   gpuSamples.push({gpuFrameMs:role==='candidate'?6:9,gpuPassMs:{atmosphere:1},gpuPassTruncated:false});
   if(record)cpuSamples.push({submitMs:1,fencedMs:10});
   if(role==='candidate'){tokens.push({phase:Math.min(phase,11),reset:phase===0,reuse:!bad&&phase>=12});phase++;}
  },awaitSamples:async()=>{},getUniforms:()=>({words:[1]}),
  capture:async name=>({image:{name,sha256:'same'},hdr:{width:1,height:1,bytesPerRow:8}}),
  readHdr:async()=>new Uint8Array(8)}};
}
test('managed cost helper retains six ABBAAB cohorts and all measured CPU/GPU samples',async()=>{
 const f=fixture(),report=await runSolarManagedCostCohorts(f.options);
 assert.deepEqual(f.roles,['canonical','candidate','candidate','canonical','canonical','candidate']);
 assert.equal(report.cohorts.length,6);assert.equal(report.analyses.length,6);
 for(const c of report.cohorts){assert.equal(c.gpu.length,24);assert.equal(c.cpu.length,24);assert.equal(c.uniforms.length,24);}
 assert.equal(report.defaultActivated,false);assert.equal(report.performanceAccepted,false);
 assert.match(report.baselineTracking,/not an untracked production baseline/);
});
test('unconverged candidate frames fail rather than becoming timing evidence',async()=>{
 await assert.rejects(runSolarManagedCostCohorts(fixture(true).options),/completed history/);
});
test('uniform drift cannot be attributed to a static history timing comparison',async()=>{
 const f=fixture();let tick=0;f.options.getUniforms=()=>({words:[tick++]});
 await assert.rejects(runSolarManagedCostCohorts(f.options),/uniforms must be identical/);
});
test('source-projected comparison retains full clock-varying packets and rejects reachable drift',async()=>{
 const f=fixture();let tick=0;
 f.options.uniformProjection={wordCount:2,words:[0]};
 f.options.getUniforms=()=>({wordCount:2,words:[42,tick++]});
 const report=await runSolarManagedCostCohorts(f.options);
 assert.equal(report.cohorts[0].uniforms[0].words[1],0);
 assert.equal(report.cohorts[5].uniforms[23].words[1],143);
 const bad=fixture();bad.options.uniformProjection={wordCount:2,words:[1]};let serial=0;
 bad.options.getUniforms=()=>({wordCount:2,words:[42,serial++]});
 await assert.rejects(runSolarManagedCostCohorts(bad.options),/uniforms must be identical/);
});
