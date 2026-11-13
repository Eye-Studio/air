import assert from 'node:assert/strict';
import {analyzeHdrPair} from '../../engine/render/hdr-pair-error.mjs';

/** Same-owner static QA, not an untracked production baseline or browser FPS. */
export async function runSolarManagedCostCohorts({draw,select,awaitSamples,capture,readHdr,getUniforms,
  gpuSamples,cpuSamples,tokens,uniformProjection=null,progress=async()=>{}}) {
  if(uniformProjection!==null){
    const {wordCount,words}=uniformProjection;
    assert.ok(Number.isSafeInteger(wordCount)&&wordCount>0&&wordCount<=256&&Array.isArray(words)&&words.length>0);
    assert.ok(words.every((word,i)=>Number.isSafeInteger(word)&&word>=0&&word<wordCount&&(i===0||word>words[i-1])));
  }
  const compareUniforms=u=>{
    if(!uniformProjection)return JSON.stringify(u);
    assert.equal(u.wordCount,uniformProjection.wordCount);assert.equal(u.words.length,u.wordCount);
    return JSON.stringify(uniformProjection.words.map(i=>u.words[i]));
  };
  const sequence=['canonical','candidate','candidate','canonical','canonical','candidate'],cohorts=[];
  for(const [index,role] of sequence.entries()) {
    select(role);
    for(let i=0;i<12;i++)await draw();
    await awaitSamples();
    const firstGpu=gpuSamples.length,firstCpu=cpuSamples.length,firstToken=tokens.length,uniforms=[];
    for(let i=0;i<24;i++){await draw(true);uniforms.push(getUniforms());}
    await awaitSamples();
    const measuredTokens=tokens.slice(firstToken);
    assert.equal(measuredTokens.length,role==='candidate'?24:0);
    if(role==='candidate')assert.ok(measuredTokens.every(t=>t.reuse&&!t.reset),'Measured frames require completed history');
    const frame=await capture(`managed-cost-${index}-${role}`);
    const gpu=gpuSamples.slice(firstGpu),cpu=cpuSamples.slice(firstCpu);
    assert.equal(gpu.length,24);assert.equal(cpu.length,24);
    cohorts.push({index,role,gpu,cpu,tokens:measuredTokens,uniforms,...frame});
    await progress({index,role,completed:index+1});
  }
  const uniformKey=compareUniforms(cohorts[0].uniforms[0]);
  assert.ok(cohorts.every(c=>c.uniforms.every(u=>compareUniforms(u)===uniformKey)),'Static cohort uniforms must be identical');
  const baseline=await readHdr(cohorts[0].image.name),analyses=[];
  for(const c of cohorts){
    const analysis=analyzeHdrPair({width:c.hdr.width,height:c.hdr.height,bytesPerRow:c.hdr.bytesPerRow,
      baseline,candidate:await readHdr(c.image.name)});
    assert.equal(analysis.status,'PASS');
    assert.equal(c.image.sha256,cohorts[0].image.sha256,'Display images must match');
    analyses.push({index:c.index,role:c.role,analysis});
  }
  return {schema:1,sequence,warmFrames:12,measuredFrames:24,cohorts,analyses,uniformProjection,
    defaultActivated:false,performanceAccepted:false,
    baselineTracking:'Both roles retain owned content tracking and allocated history; not an untracked production baseline',
    scope:'Balanced static full-RHI canonical-primary QA, raster Rocket excluded; not ordinary browser FPS or moving reuse'};
}
