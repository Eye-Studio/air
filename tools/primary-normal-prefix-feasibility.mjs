import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadArchivedFrustumDepth} from './analyze-frustum-depth-residual.mjs';
import {analyzePrimarySegments,primaryExhaustedPixels} from './primary-relief-segment-feasibility.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {proposeParentNormalPrefix} from '../engine/world/parent-normal-prefix-proposal.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');

export function analyzePrimaryNormalPrefixes(){
  const input=readFileSync(new URL('../docs/evidence/primary-segment-feasibility-20261116.zip',import.meta.url));
  const scalar=readFileSync(new URL('../docs/evidence/primary-prefix-20261116.zip',import.meta.url));
  assert.equal(sha(input),'e2b7948939f489e8042b12712dfb60a2d4ca23d7c757039d979b10e9f55e8076');
  assert.equal(sha(scalar),'46dde331354198773e7d2766869fe9f5c2f3d009ed5cb2d25636474874541f6f');
  const files=unzipSync(input),stepFiles=unzipSync(scalar),stepReport=JSON.parse(Buffer.from(stepFiles['probe/report.json']));
  const f=loadArchivedFrustumDepth(),captured=analyzePrimarySegments(f,Buffer.from(files['probe/output.bin']),primaryExhaustedPixels());
  const model=buildComposedReliefEnvelope(f.field,{affineVertical:true,heightPolynomial:true,supportCrossings:true,tightSmoothstep:true});
  const frame={cameraPosition:Array.from(f.u.slice(4,7)),bodyCenter:Array.from(f.u.slice(56,59)),bodyRadius:f.u[89],cameraHeight:f.u[59]};
  const rows=captured.rows.map((row,i)=>{
    const pixel=[row.x,row.y],control=stepReport.rows[i];assert.deepEqual(control.pixel,pixel);
    const args={...frame,origin:row.origin,direction:row.direction,t0:row.t0,t1:row.t1};
    const proposal=proposeParentNormalPrefix(args);
    const bound=proposal.status==='proposed'?model.querySegment({...args,t1:proposal.t1}):null;
    const span=proposal.status==='proposed'?proposal.t1-row.t0:0;
    const positiveInCpuModel=bound?.status==='bounded'&&bound.field.min>0;
    return {pixel,proposal,bound,span,baselineConservativeReach:control.baselineSpan,
      positiveInCpuModel,longerThanConservativeReach:positiveInCpuModel&&span>control.baselineSpan};
  });
  const prefixQueries=rows.filter(r=>r.bound!==null).length;
  return {version:1,rows,prefixQueries,baselineReplayQueries:captured.queries,
    totalFieldQueries:captured.queries+prefixQueries,proposalCoordinateEvaluations:rows.length,
    positive:rows.filter(r=>r.positiveInCpuModel).length,
    longer:rows.filter(r=>r.longerThanConservativeReach).length,
    sourcePolicy:'unchanged-canonical-angles/full-height-mixing',gpuExecuted:false,
    gpuFieldCertified:false,visibilityAccepted:false,ordinaryAccepted:false,fpsAccepted:false,
    scope:'CPU one-prefix feasibility against archived extracted conservative first reach; not actual overrelaxed root progress or net frame cost'};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const report=analyzePrimaryNormalPrefixes();
  if(process.argv[2])writeFileSync(resolve(process.argv[2]),JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({rays:report.rows.length,prefixQueries:report.prefixQueries,totalFieldQueries:report.totalFieldQueries,positive:report.positive,longer:report.longer,
    spans:report.rows.map(r=>r.span)}));
}
