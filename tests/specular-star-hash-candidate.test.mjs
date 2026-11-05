import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {analyzeStarHashCandidate} from '../tools/analyze-specular-star-hash.mjs';
import {starHashIdentity} from '../tools/specular-star-hash-identity.mjs';
const read=name=>JSON.parse(readFileSync(new URL(`../docs/evidence/${name}`,import.meta.url),'utf8'));
function fixture(){
  const references=[read('specular-stage-20261105-vulkan.json'),read('specular-stage-20261105-dx12.json')];
  const plan={...read('specular-stage-20261105-plan.json'),skyHashCandidate:'fn starHash(p: vec3f) -> f32 { return 0.5; }',
    skyOriginalSource:'fn starHash(p: vec3f) -> f32 { return 0.0; }\n\nfn rotateY(v:vec3f,a:f32)->vec3f{return v;}'};
  const identity=starHashIdentity(plan);
  const runs=[];
  for(const reference of references)for(const mode of ['full-before','candidate','full-after']){
    const report=structuredClone(reference);
    report.skyComponentDiagnostic={component:mode==='candidate'?'candidate':'full',modifiedStage:'specularSolarLighting',
      shaderIdentity:{originalSha256:identity.originalSha256,diagnosticSha256:mode==='candidate'?identity.diagnosticSha256:identity.originalSha256}};
    if(mode==='candidate'){
      report.actualOutputSha256='c'.repeat(64);
      const color=report.stageProbeWordLayout.findIndex(f=>f?.path==='leaf.color.x');
      for(const r of report.stageProbes)if(r.stageIndex>=3)r.words[color]=0;
    }
    runs.push({backend:reference.backend,mode,reports:[report,{...structuredClone(report),repeat:1}]});
  }
  return{references,plan,runs};
}
test('candidate preserves earlier/non-color records and recovers original controls',()=>{
  const input=fixture(),before=structuredClone(input),result=analyzeStarHashCandidate(input);
  assert.deepEqual(input,before);assert.equal(result.originalOutputsAndCheckpointsRecovered,true);
  assert.equal(result.restoredRepeatsStable,true);assert.equal(result.candidate.length,6);
  for(const run of input.runs)for(const report of run.reports){const identity=report.skyComponentDiagnostic.shaderIdentity;
    report.skyComponentDiagnostic.shaderIdentity={diagnosticSha256:identity.diagnosticSha256,originalSha256:identity.originalSha256};}
  assert.equal(analyzeStarHashCandidate(input).originalOutputsAndCheckpointsRecovered,true);
});
test('missing controls, changed inputs, unstable repeats and forged source identities reject',()=>{
  for(const mutate of [x=>x.runs.pop(),x=>x.runs[0].mode='candidate',x=>delete x.plan.skyHashCandidate,
    x=>x.runs[1].reports[1].repeat=0,x=>x.runs[1].reports[1].actualOutputSha256='d'.repeat(64),
    x=>{for(const r of x.runs[1].reports)r.stageProbes[0].words[0]^=1;},
    x=>{for(const run of x.runs.filter(r=>r.backend==='Vulkan'&&r.mode!=='candidate'))for(const r of run.reports)r.stageProbes[0].words[0]^=1;},
    x=>{for(const r of x.runs[4].reports)r.skyComponentDiagnostic.shaderIdentity.diagnosticSha256='c'.repeat(64);},
    x=>{for(const r of x.runs[1].reports)r.stageProbes.pop();},
    x=>x.plan.skyHashCandidate=x.plan.skyHashCandidate.replace('0.5','0.6'),
    x=>x.plan.skyOriginalSource+='\n// changed source',
  ]){const input=fixture();mutate(input);assert.throws(()=>analyzeStarHashCandidate(input));}
});
