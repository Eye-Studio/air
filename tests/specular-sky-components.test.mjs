import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {analyzeSkyComponents} from '../tools/analyze-specular-sky-components.mjs';

const baseline=JSON.parse(readFileSync(new URL('../docs/evidence/specular-stage-20261105-vulkan.json',import.meta.url),'utf8'));
const plan=JSON.parse(readFileSync(new URL('../docs/evidence/specular-stage-20261105-plan.json',import.meta.url),'utf8'));
function fixture() {
  const references=['Vulkan','Dx12'].map(backend=>({...structuredClone(baseline),backend}));
  const modes=['full-before','stars','atmosphere','sun','ring','full-after'];
  const runs=[];
  for (const reference of references) for (const mode of modes) {
    const report=structuredClone(reference), component=mode.startsWith('full')?'full':mode;
    report.skyComponentDiagnostic={component,modifiedStage:'specularSolarLighting',productionShaderChanged:false,
      shaderIdentity:{originalSha256:'a'.repeat(64),diagnosticSha256:(component==='full'?'a':String(modes.indexOf(mode))).repeat(64)}};
    runs.push({backend:reference.backend,mode,reports:[report,{...structuredClone(report),repeat:1}]});
  }
  return {references,plan:structuredClone(plan),runs};
}
test('complete repeated controls preserve input and expose component words/sum residuals',()=>{
  const input=fixture(),before=structuredClone(input),result=analyzeSkyComponents(input);
  assert.deepEqual(input,before);assert.equal(result.fullOutputRecovery,true);
  assert.equal(result.earlierAndNonColorRecordsPreserved,true);assert.equal(result.points.length,6);
  assert.deepEqual(result.points[0].componentBitEqual,{stars:true,atmosphere:true,sun:true,ring:true});
  assert.equal(result.points[0].values.Vulkan.hitT,-1);
  assert.ok(result.points[0].values.Vulkan.sumMinusOriginal.some(v=>v!==0));
});
test('incomplete runs, forged provenance, unstable repeats and changed inputs reject',()=>{
  for (const mutate of [
    x=>x.runs.pop(),x=>x.runs[0].reports.pop(),x=>x.runs[1].mode='sun',
    x=>x.runs[1].reports[1].repeat=0,
    x=>x.runs[1].reports[1].actualOutputSha256='f'.repeat(64),
    x=>{for(const r of x.runs[0].reports)r.actualOutputSha256='f'.repeat(64);},
    x=>{for(const r of x.runs[1].reports)r.skyComponentDiagnostic.shaderIdentity.originalSha256='b'.repeat(64);},
    x=>{for(const r of x.runs[1].reports)r.stageProbes[0].words[0]^=1;},
    x=>{for(const r of x.runs[1].reports)r.stageProbes.pop();},
    x=>{for(const run of x.runs.filter(r=>r.backend==='Vulkan'&&r.mode.startsWith('full-')))for(const r of run.reports)r.stageProbes[0].words[0]^=1;},
  ]) { const input=fixture();mutate(input);assert.throws(()=>analyzeSkyComponents(input)); }
});
