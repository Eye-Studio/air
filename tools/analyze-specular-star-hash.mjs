import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compareSpecularStageProbes} from './compare-specular-stage-probes.mjs';
import {starHashIdentity} from './specular-star-hash-identity.mjs';

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function analyzeStarHashCandidate({plan,references,runs}) {
  const expectedIdentity=starHashIdentity(plan);
  if (!Array.isArray(references)||references.length!==2||references[0].backend===references[1].backend
    || !Array.isArray(runs)||runs.length!==6) throw Error('Two backends and three runs each required');
  const candidates=[],identities=[];
  for (const reference of references) {
    const selected=runs.filter(run=>run.backend===reference.backend);
    if (!same(selected.map(run=>run.mode).sort(),['candidate','full-after','full-before'])) throw Error('Complete candidate/control inventory required');
    let before,candidate;
    for (const mode of ['full-before','candidate','full-after']) {
      const run=selected.find(run=>run.mode===mode);
      if (run.reports?.length!==2) throw Error('Two restored repeats required');
      const [a,b]=run.reports;
      compareSpecularStageProbes(a,b,a,b,plan);
      if (a.repeat!==0||b.repeat!==1||a.backend!==reference.backend||!same(a.stageProbes,b.stageProbes)
        ||a.actualOutputSha256!==b.actualOutputSha256||!same(a.skyComponentDiagnostic,b.skyComponentDiagnostic)) throw Error('Stable distinct repeats required');
      const diagnostic=a.skyComponentDiagnostic,identity=diagnostic?.shaderIdentity;
      if (diagnostic?.component!==(mode==='candidate'?'candidate':'full')||diagnostic.modifiedStage!=='specularSolarLighting'
        || !/^[0-9a-f]{64}$/.test(identity?.originalSha256??'')||!/^[0-9a-f]{64}$/.test(identity?.diagnosticSha256??'')) throw Error('Candidate provenance missing');
      if (mode!=='candidate') {
        const recovery=compareSpecularStageProbes(a,reference,reference,reference,plan);
        if (identity.originalSha256!==identity.diagnosticSha256||recovery.points.some(p=>p.stages.some(s=>s.semanticWords))) throw Error('Original output/checkpoint recovery failed');
      } else {
        if (identity.originalSha256===identity.diagnosticSha256) throw Error('Candidate source did not change');
        identities.push(identity);candidate=a;
      }
      if (mode==='full-before') before=a;
      if (identity.originalSha256!==before.skyComponentDiagnostic.shaderIdentity.originalSha256) throw Error('Original source changed');
    }
    const delta=compareSpecularStageProbes(before,candidate,before,candidate,plan);
    for(const point of delta.points)for(const stage of point.stages) {
      // Inspect every word, not the comparator's bounded field preview.
      const a=before.stageProbes.find(r=>r.pointIndex===point.pointIndex&&r.stageIndex===stage.stageIndex);
      const b=candidate.stageProbes.find(r=>r.pointIndex===point.pointIndex&&r.stageIndex===stage.stageIndex);
      for(const [i,field]of before.stageProbeWordLayout.entries())if(a.words[i]!==b.words[i]
        &&(stage.stageIndex<plan.stageIds.indexOf('specularSolarLighting')||(field&&!/^leaf\.color\.[xyz]$/.test(field.path)))) throw Error('Candidate changed earlier or non-color semantic input');
    }
    candidates.push(candidate);
  }
  if (!identities.every(identity=>identity.originalSha256===expectedIdentity.originalSha256
    &&identity.diagnosticSha256===expectedIdentity.diagnosticSha256)||plan.stageIds.indexOf('specularSolarLighting')<0) throw Error('Matching candidate source and Solar stage required');
  const original=compareSpecularStageProbes(references[0],references[1],references[0],references[1],plan);
  const candidate=compareSpecularStageProbes(candidates[0],candidates[1],candidates[0],candidates[1],plan);
  const summarize=comparison=>comparison.points.map(point=>({x:point.x,y:point.y,firstDivergentStage:point.firstDivergentStage,
    solar:point.stages.find(stage=>stage.stageId==='specularSolarLighting')}));
  return {scope:'Selected captured native records only; not browser parity, visual acceptance or performance',
    originalOutputsAndCheckpointsRecovered:true,restoredRepeatsStable:true,earlierWordsAndNonColorSemanticWordsPreserved:true,
    shaderIdentity:identities[0],original:summarize(original),candidate:summarize(candidate)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [manifest,output]=process.argv.slice(2);if(!output||process.argv.length!==4)throw Error('Usage: analyze-specular-star-hash.mjs MANIFEST NEW_OUTPUT');
  const read=async value=>typeof value==='string'?JSON.parse(await readFile(value,'utf8')):value;
  const input=await read(manifest),references=[],runs=[];
  for(const value of input.references)references.push(await read(value));
  for(const run of input.runs){const reports=[];for(const value of run.reports)reports.push(await read(value));runs.push({...run,reports});}
  const result=analyzeStarHashCandidate({plan:await read(input.plan),references,runs});
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(result.candidate.map(p=>({x:p.x,y:p.y,firstDivergentStage:p.firstDivergentStage,solarDifferences:p.solar.semanticWords,fields:p.solar.fields}))));
}
