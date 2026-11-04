import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function compareSpecularStageProbes(a, b, referenceA, referenceB, plan) {
  const same = (x,y) => JSON.stringify(x) === JSON.stringify(y);
  if (![a,b,referenceA,referenceB].every(r=>typeof r?.capture==='string'&&r.capture.length>0
    &&typeof r.backend==='string'&&r.backend.length>0
    &&/^[0-9a-f]{64}$/.test(r.expectedOutputSha256??'')&&/^[0-9a-f]{64}$/.test(r.actualOutputSha256??''))
    || a.backend!==referenceA.backend || b.backend!==referenceB.backend) throw Error('Complete matching backend/reference identities required');
  if (![a,b,referenceA,referenceB].every(r => r?.capture === a.capture && r.expectedOutputSha256 === a.expectedOutputSha256)
    || a.actualOutputSha256 !== referenceA.actualOutputSha256 || b.actualOutputSha256 !== referenceB.actualOutputSha256) {
    throw Error('Checkpoint schedule changed final output or reference capture differs');
  }
  const layout = a.stageProbeWordLayout;
  if (plan?.schemaVersion!==1 || plan.kind!=='specular-stage-probe-plan' || !Array.isArray(plan.copies)
    || !plan.copies.length || !Array.isArray(plan.points) || !Array.isArray(plan.stageIds)) throw Error('Original probe plan required');
  if (!a.diagnosticPassBoundaries || !b.diagnosticPassBoundaries || !Array.isArray(layout) || !layout.length
    || !same(layout,b.stageProbeWordLayout) || !Array.isArray(a.stageProbes) || !a.stageProbes.length
    || a.stageProbes.length !== b.stageProbes?.length || a.stageProbes.length!==plan.copies.length
    || layout.length*4!==plan.recordStride) throw Error('Matching checkpoint ABI/records required');
  const points = new Map(), stages = new Map(), seen = new Set();
  const numeric = (word, kind) => {
    if (kind !== 'Float') return word;
    const bytes = new ArrayBuffer(4), view = new DataView(bytes); view.setUint32(0,word,true);
    const value = view.getFloat32(0,true); return Number.isFinite(value) ? value : null;
  };
  for (const [index,x] of a.stageProbes.entries()) {
    const y = b.stageProbes[index], identity = r => [r.pointIndex,r.x,r.y,r.stageId,r.stageIndex,r.tileIndex];
    const copy=plan.copies[index], requestedPoint=plan.points[copy.pointIndex];
    if (!requestedPoint || copy.byteLength!==plan.recordStride || !same(identity(x),
      [copy.pointIndex,requestedPoint.x,requestedPoint.y,plan.stageIds[copy.stageIndex],copy.stageIndex,copy.tileIndex])) throw Error('Checkpoint differs from requested plan');
    if (!same(identity(x),identity(y)) || ![x.pointIndex,x.x,x.y,x.stageIndex,x.tileIndex].every(n=>Number.isSafeInteger(n)&&n>=0)
      || typeof x.stageId !== 'string' || !x.stageId) throw Error('Checkpoint identity mismatch');
    const key = `${x.pointIndex}/${x.stageIndex}`;
    if (seen.has(key) || (stages.has(x.stageIndex)&&stages.get(x.stageIndex)!==x.stageId)) throw Error('Duplicate/inconsistent checkpoint stage');
    seen.add(key); stages.set(x.stageIndex,x.stageId);
    const point = points.get(x.pointIndex) ?? {pointIndex:x.pointIndex,x:x.x,y:x.y,firstDivergentStage:null,stages:[]};
    if (point.x!==x.x || point.y!==x.y) throw Error('Point coordinate changed between stages');
    let semanticWords=0, paddingWords=0; const fields=[];
    if (![x,y].every(r=>Array.isArray(r.words)&&r.words.length===layout.length
      &&r.words.every(w=>Number.isInteger(w)&&w>=0&&w<=0xffffffff))) throw Error('Incomplete checkpoint words');
    for (let word=0; word<layout.length; word++) {
      if (x.words[word]===y.words[word]) continue;
      const field=layout[word];
      if (field===null) {paddingWords++;continue;}
      semanticWords++;
      if (fields.length<8) fields.push({word,path:field.path,kind:field.kind,aWord:x.words[word],bWord:y.words[word],
        a:numeric(x.words[word],field.kind),b:numeric(y.words[word],field.kind)});
    }
    point.stages.push({stageIndex:x.stageIndex,stageId:x.stageId,semanticWords,paddingWords,fields});
    points.set(x.pointIndex,point);
  }
  for (const point of points.values()) {
    point.stages.sort((x,y)=>x.stageIndex-y.stageIndex);
    if (point.stages.length!==stages.size || point.stages.some((s,i)=>s.stageIndex!==i)) throw Error('Missing checkpoint stage');
    point.firstDivergentStage=point.stages.find(s=>s.semanticWords>0)?.stageId??null;
  }
  return {scope:'Selected native backend checkpoints, not a browser oracle or performance acceptance',
    aBackend:a.backend,bBackend:b.backend,referenceOutputsPreserved:true,
    aOutputSha256:a.actualOutputSha256,bOutputSha256:b.actualOutputSha256,points:[...points.values()]};
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [a,b,referenceA,referenceB,plan,output]=process.argv.slice(2);
  if (!output || process.argv.length!==8) throw Error('Usage: compare-specular-stage-probes.mjs PROBE_A PROBE_B REFERENCE_A REFERENCE_B PLAN NEW_OUTPUT');
  const reports=[]; for (const file of [a,b,referenceA,referenceB]) reports.push(JSON.parse(await readFile(file,'utf8')));
  const result=compareSpecularStageProbes(...reports,JSON.parse(await readFile(plan,'utf8')));
  await writeFile(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({referenceOutputsPreserved:result.referenceOutputsPreserved,
    points:result.points.map(p=>({x:p.x,y:p.y,firstDivergentStage:p.firstDivergentStage}))}));
}
