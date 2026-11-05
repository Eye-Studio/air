import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compareSpecularStageProbes } from './compare-specular-stage-probes.mjs';

const modes = ['full-before', 'stars', 'atmosphere', 'sun', 'ring', 'full-after'];
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
function float(word) {
  const buffer = new ArrayBuffer(4), view = new DataView(buffer);
  view.setUint32(0,word,true);
  const value=view.getFloat32(0,true);
  if (!Number.isFinite(value)) throw Error('Nonfinite sky checkpoint');
  return value;
}

export function analyzeSkyComponents({ plan, references, runs }) {
  if (!Array.isArray(references) || references.length!==2 || references[0].backend===references[1].backend
    || !Array.isArray(runs) || runs.length!==12) throw Error('Two backends and six complete runs each required');
  const selected = new Map(), shaderHashes = new Map();
  for (const reference of references) {
    const backendRuns=runs.filter(r=>r.backend===reference.backend);
    if (backendRuns.length!==6 || !same([...backendRuns.map(r=>r.mode)].sort(),[...modes].sort())) throw Error('Missing/duplicate sky run');
    for (const run of backendRuns) {
      if (!Array.isArray(run.reports) || run.reports.length!==2) throw Error('Two restored reports required');
      const [a,b]=run.reports;
      if (a.repeat!==0 || b.repeat!==1) throw Error('Distinct restored repeat identities required');
      // Self references validate inventory/ABI only, NOT output preservation.
      compareSpecularStageProbes(a,b,a,b,plan);
      if (a.backend!==reference.backend || !same(a.stageProbes,b.stageProbes)
        || a.actualOutputSha256!==b.actualOutputSha256 || !same(a.skyComponentDiagnostic,b.skyComponentDiagnostic)) throw Error('Unstable restored sky run');
      const component=run.mode.startsWith('full-')?'full':run.mode;
      const diagnostic=a.skyComponentDiagnostic, identity=diagnostic?.shaderIdentity;
      if (diagnostic?.component!==component || diagnostic.modifiedStage!=='specularSolarLighting'
        || diagnostic.productionShaderChanged!==false || !/^[0-9a-f]{64}$/.test(identity?.originalSha256??'')
        || !/^[0-9a-f]{64}$/.test(identity?.diagnosticSha256??'')) throw Error('Sky shader provenance missing');
      const prior=shaderHashes.get(component);
      if (prior && !same(prior,identity)) throw Error('Backend diagnostic shaders differ');
      shaderHashes.set(component,identity);
      if (component==='full') {
        if (identity.originalSha256!==identity.diagnosticSha256) throw Error('Identity control changed shader');
        compareSpecularStageProbes(a,b,reference,reference,plan);
        const recovery=compareSpecularStageProbes(a,reference,reference,reference,plan);
        if (recovery.points.some(point=>point.stages.some(stage=>stage.semanticWords!==0))) throw Error('Original semantic checkpoint recovery failed');
      } else if (identity.originalSha256===identity.diagnosticSha256) throw Error('Component shader unchanged');
      selected.set(`${reference.backend}/${run.mode}`,a);
    }
    const before=selected.get(`${reference.backend}/full-before`), after=selected.get(`${reference.backend}/full-after`);
    if (!same(before.stageProbes,after.stageProbes)) throw Error('Full checkpoint recovery failed');
    const layout=before.stageProbeWordLayout;
    for (const component of modes.slice(1,5)) {
      const report=selected.get(`${reference.backend}/${component}`);
      compareSpecularStageProbes(before,report,before,report,plan);
      for (const [index,record] of report.stageProbes.entries()) for (const [word,field] of layout.entries()) {
        if (field===null) continue;
        const isColor=/^leaf\.color\.[xyz]$/.test(field.path);
        const afterSolar=record.stageIndex>=plan.stageIds.indexOf('specularSolarLighting');
        if ((!isColor || !afterSolar) && record.words[word]!==before.stageProbes[index].words[word]) throw Error('Component changed non-color or earlier-stage record');
      }
    }
  }
  const originalHash=shaderHashes.get('full')?.originalSha256;
  if ([...shaderHashes.values()].some(identity=>identity.originalSha256!==originalHash)) throw Error('Component original source differs');
  if (plan.stageIds.filter(id=>id==='specularSolarLighting').length!==1) throw Error('Solar stage required');
  const points=[];
  for (const [pointIndex,point] of plan.points.entries()) {
    const values={};
    for (const reference of references) {
      const backend=reference.backend, baseline=selected.get(`${backend}/full-before`);
      const colorWords=['x','y','z'].map(axis=>baseline.stageProbeWordLayout.findIndex(f=>f?.path===`leaf.color.${axis}`));
      const hitWord=baseline.stageProbeWordLayout.findIndex(f=>f?.path==='leaf.hit.t');
      if (colorWords.includes(-1) || hitWord===-1) throw Error('Sky color/hit ABI missing');
      const colors={}, bits={}; let hitT;
      for (const mode of modes.slice(0,5)) {
        const record=selected.get(`${backend}/${mode}`).stageProbes.find(r=>r.pointIndex===pointIndex&&r.stageId==='specularSolarLighting');
        bits[mode]=colorWords.map(i=>record.words[i]);colors[mode]=bits[mode].map(float);hitT=float(record.words[hitWord]);
      }
      const sum=[0,1,2].map(i=>modes.slice(1,5).reduce((total,mode)=>total+colors[mode][i],0));
      values[backend]={hitT,colors,bits,componentSum:sum,sumMinusOriginal:sum.map((v,i)=>v-colors['full-before'][i])};
    }
    const [a,b]=references.map(r=>values[r.backend]);
    points.push({pointIndex,...point,values,componentBitEqual:Object.fromEntries(modes.slice(1,5).map(mode=>[mode,same(a.bits[mode],b.bits[mode])]))});
  }
  return {scope:'Return-selection diagnosis; compiler-context changes remain possible, not browser parity or performance acceptance',
    sumMethod:'Approximate JavaScript f64 component sum, not WGSL ordered f32 arithmetic',
    restoredRepeatsStable:true,fullOutputRecovery:true,earlierAndNonColorRecordsPreserved:true,shaderIdentities:Object.fromEntries(shaderHashes),points};
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [manifest,output]=process.argv.slice(2);
  if (!output || process.argv.length!==4) throw Error('Usage: analyze-specular-sky-components.mjs MANIFEST NEW_OUTPUT');
  const read=async file=>JSON.parse(await readFile(file,'utf8'));
  const materialize=async value=>typeof value==='string'?read(value):value;
  const input=await read(manifest), references=[];
  for (const value of input.references) references.push(await materialize(value));
  const runs=[];
  for (const run of input.runs) { const reports=[];for (const value of run.reports) reports.push(await materialize(value));runs.push({...run,reports}); }
  const result=analyzeSkyComponents({plan:await materialize(input.plan),references,runs});
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({fullOutputRecovery:result.fullOutputRecovery,points:result.points.map(p=>({x:p.x,y:p.y,componentBitEqual:p.componentBitEqual}))}));
}
