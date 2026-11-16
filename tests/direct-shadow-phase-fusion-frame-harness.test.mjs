import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import {createPointProfileFetch} from '../tools/helpers/point-profile-fetch.mjs';

// Never import GPU CLI entrypoints: these checks do not create a device or fetch.
const source=await readFile(new URL('../tools/direct-shadow-frame-gpu.mjs',import.meta.url),'utf8');
const wrapper=await readFile(new URL('../tools/direct-shadow-phase-fusion-cost-gpu.mjs',import.meta.url),'utf8');
const start=source.indexOf("  const fusionCanonicalPolicy=variant==='phase-fusion-hard-depth-canonical-cost';");
const end=source.indexOf('  const skyResetPolicy=',start);
assert.ok(start>=0&&end>start);
const policy=source.slice(start,end)+'\nresult={fusionPolicy,emitterBatchPolicy,candidateOnly,legacyBatchReference,emitterPairs};';
function evaluate(variant,env={},pointOrigin='https://localhost:4196'){
  const context={variant,process:{env},pointOrigin,assert};vm.runInNewContext(policy,context);
  return JSON.parse(JSON.stringify(context.result));
}

test('fusion forces isolated two-role lane comparison and rejects conflicting flags',()=>{
  const expected={fusionPolicy:true,emitterBatchPolicy:true,candidateOnly:false,legacyBatchReference:true,emitterPairs:false};
  assert.deepEqual(evaluate('phase-fusion-cost'),expected);
  assert.deepEqual(evaluate('phase-fusion-hard-depth-cost'),expected);
  assert.deepEqual(evaluate('phase-fusion-cost',{AIR_EMITTER_BATCH_REFERENCE:'legacy-query'}),expected);
  for(const env of [{AIR_EMITTER_BATCH_CANDIDATE_ONLY:'1'},{AIR_EMITTER_BATCH_PAIRS:'1'},
    {AIR_EMITTER_BATCH_REFERENCE:'canonical'}])assert.throws(()=>evaluate('phase-fusion-cost',env));
  assert.throws(()=>evaluate('phase-fusion-cost',{},null));
});

test('old batch routes retain their environment-controlled decisions',()=>{
  assert.deepEqual(evaluate('emitter-batch-cost',{AIR_EMITTER_BATCH_PAIRS:'1',AIR_EMITTER_BATCH_REFERENCE:'legacy-query'}),
    {fusionPolicy:false,emitterBatchPolicy:true,candidateOnly:false,legacyBatchReference:true,emitterPairs:true});
  assert.equal(evaluate('canonical',{AIR_EMITTER_BATCH_CANDIDATE_ONLY:'1'}).candidateOnly,false);
  assert.equal(evaluate('emitter-batch-cost',{AIR_EMITTER_BATCH_CANDIDATE_ONLY:'1'}).candidateOnly,true);
});

test('point source is mandatory, HTTPS verified, ready/detail/version fail closed',()=>{
  assert.ok(source.includes('pointFetch=fusionPolicy?createPointProfileFetch(pointOrigin):undefined'));
  assert.ok(source.includes('buildIndirectPrimaryFrameFixture({width,height,...(fusionPolicy?{pointFetch}:{})})'));
  assert.ok(source.includes("scene.metadata.pointStatus?.status,'ready'"));
  assert.ok(source.includes('scene.metadata.pointDetail,true'));
  assert.ok(source.includes('scene.metadata.reliefVersion>=3'));
  assert.ok(source.includes('fixtureRealdata:metadata.realdata'));
  for(const origin of ['http://localhost:4196','https://user:password@localhost:4196','https://localhost:4196/path'])
    assert.throws(()=>createPointProfileFetch(origin));
  assert.equal(typeof createPointProfileFetch('https://localhost:4196'),'function');
  assert.ok(!wrapper.includes('NODE_TLS_REJECT_UNAUTHORIZED'));
});

test('full owner comparison retains exact outputs, all modes and all warm timing evidence',()=>{
  assert.ok(source.includes(':fusionPolicy?fuseDirectShadowQueryPhases(laneGraph,'));
  assert.ok(source.includes('baseline:fusionCanonicalPolicy?base:legacyBatchReference?laneGraph:'));
  assert.ok(source.includes('emitterBatchPolicy?[0,.5,1.5,2,2.5,3,-1,-2]'));
  assert.ok(source.includes('for(let sample=fusionPolicy?-12:-1;sample<(fusionPolicy?28:4);sample++)'));
  assert.ok(source.includes("sample%2===0?['baseline','candidate']:['candidate','baseline']"));
  assert.ok(source.includes('if(sample>=0||fusionPolicy)'));
  assert.ok(source.includes("assert.deepEqual(bytes,expected,'Every output word must match the canonical complete graph')"));
  assert.ok(source.includes('assert.equal(records.length,640'));
  assert.ok(source.includes('warmupSamplesPerRoleMode:12,measuredSamplesPerRoleMode:28'));
  assert.ok(source.includes('assert.ok(lineWitnessChannels>100'));
  assert.ok(!source.includes("cost=fusionPolicy"));
});

test('bounded wrapper forwards the origin and preserves one owned 300 second process',()=>{
  assert.ok(wrapper.includes('variant,origin]'));
  assert.ok(wrapper.includes("variant='phase-fusion-cost'"));
  assert.ok(wrapper.includes("['phase-fusion-cost','phase-fusion-hard-depth-cost','phase-fusion-hard-depth-canonical-cost'].includes(variant)"));
  assert.ok(wrapper.includes('deadlineMs:300000'));
  assert.ok(wrapper.includes('createPointProfileFetch(origin)'));
  assert.ok(wrapper.includes("join(out,'owner.json')"));
  assert.ok(wrapper.includes('if(!owner.passed)process.exitCode=1'));
});

test('canonical cost uses ordinary base with hard-depth candidate and truthful provenance',()=>{
  const variant='phase-fusion-hard-depth-canonical-cost';
  assert.deepEqual(evaluate(variant),{fusionPolicy:true,emitterBatchPolicy:true,
    candidateOnly:false,legacyBatchReference:false,emitterPairs:false});
  for(const env of [{AIR_EMITTER_BATCH_CANDIDATE_ONLY:'1'},{AIR_EMITTER_BATCH_PAIRS:'1'},
    {AIR_EMITTER_BATCH_REFERENCE:'legacy-query'},{AIR_EMITTER_BATCH_REFERENCE:'canonical'}])
    assert.throws(()=>evaluate(variant,env));
  assert.throws(()=>evaluate(variant,{},null));
  const expression=source.match(/const graphs=(.*);/)[1];
  for(const [canonical,legacy,expected] of [[true,false,'ordinary'],[false,true,'lanes']]){
    const context={candidateOnly:false,retainedBaseline:false,cost:false,
      fusionCanonicalPolicy:canonical,legacyBatchReference:legacy,initPolicy:false,depthPolicy:false,
      variant,base:{kind:'ordinary'},laneGraph:{kind:'lanes'},candidate:{kind:'fused'}};
    vm.runInNewContext('result='+expression,context);
    assert.equal(context.result.baseline.kind,expected);
    assert.equal(context.result.candidate.kind,'fused');
  }
  assert.ok(source.includes("const fusionDepthPolicy=fusionCanonicalPolicy||variant==='phase-fusion-hard-depth-cost'"));
  assert.ok(source.includes("baseline:fusionCanonicalPolicy?'ordinary-direct':'legacy-query-lanes'"));
  assert.ok(source.includes('...(fusionCanonicalPolicy?{canonicalComparison:true}:{})'));
  assert.ok(source.includes('canonicalParityVerified:!candidateOnly&&!legacyBatchReference'));
  assert.ok(source.includes('if(fusionCanonicalPolicy)assert.equal(base.manifest.bytesPerPixel,16'));
});

test('hard depth admission is once per candidate bank and records actual dispatches only on new route',()=>{
  assert.ok(source.includes("fusionDepthPolicy&&name==='candidate'?{resolveDispatchDepths:createDirectShadowPhaseFusionDepthResolver(laneGraph,graph,h.window.EngineWgslModuleSelector)}"));
  assert.ok(source.includes("if(depthPolicy||fusionDepthPolicy&&name==='candidate')timedEncoder.beginComputePass"));
  assert.ok(source.includes('actualDispatches.push(a);pass.dispatchWorkgroups(...a)'));
  assert.ok(source.includes("...(depthPolicy||fusionDepthPolicy&&name==='candidate'?{dispatches:actualDispatches}:{})"));
  assert.ok(source.includes('assert.equal(records.length,640'));
});
