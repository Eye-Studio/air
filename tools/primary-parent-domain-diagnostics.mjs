import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadArchivedFrustumDepth} from './analyze-frustum-depth-residual.mjs';
import {analyzePrimarySegments,primaryExhaustedPixels} from './primary-relief-segment-feasibility.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';

/** Classifies an enclosure, NOT actual scalar signs, physical crossings or the
 * cause of interval width. Zero-inclusive bounds must remain UNKNOWN. */
export function classifyParentDirectionInterval({min,max}={}){
  if(!Number.isFinite(min)||!Number.isFinite(max)||min>max)throw TypeError('Finite ordered direction interval required');
  const normal=2**-126,maxAbs=Math.max(Math.abs(min),Math.abs(max));
  if(min===0&&max===0)return 'exact-zero-enclosure';
  if(min<0&&max>0)return maxAbs<normal?'zero-straddling-subnormal':'zero-straddling-normal-range';
  if(min===0||max===0)return maxAbs<normal?'zero-touching-subnormal':'zero-touching-normal-range';
  if(Math.min(Math.abs(min),Math.abs(max))<normal)return 'same-sign-possible-ftz';
  return 'fixed-normal-sign';
}

export function analyzeArchivedParentDomains(){
  const archive=readFileSync(new URL('../docs/evidence/primary-segment-feasibility-20261116.zip',import.meta.url));
  const archiveSha256=createHash('sha256').update(archive).digest('hex');
  assert.equal(archiveSha256,'e2b7948939f489e8042b12712dfb60a2d4ca23d7c757039d979b10e9f55e8076');
  const files=unzipSync(archive),raw=Buffer.from(files['probe/output.bin']);
  const f=loadArchivedFrustumDepth(),pixels=primaryExhaustedPixels();
  const baseline=analyzePrimarySegments(f,raw,pixels);
  const model=buildComposedReliefEnvelope(f.field,{affineVertical:true,heightPolynomial:true,
    supportCrossings:true,tightSmoothstep:true,parentDiagnostics:true});
  const frame={cameraPosition:Array.from(f.u.slice(4,7)),bodyCenter:Array.from(f.u.slice(56,59)),bodyRadius:f.u[89],cameraHeight:f.u[59]};
  const counts={},axisCounts={},axisIndex={fixedX:0,fixedY:1,positiveZ:2};
  const rows=baseline.rows.map(row=>{
    const queries=[];
    const classification=classifyEnvelopeRay({t0:row.t0,t1:row.t1,maxQueries:8,minSpan:.25,maxDepth:32,stopAtFirstUnresolved:true,
      query(t0,t1){
        const bound=model.querySegment({...frame,origin:row.origin,direction:row.direction,t0,t1});
        const diagnostic=bound.parentDiagnostic;
        const axes=diagnostic?.failedAxes.map(axis=>{
          assert.ok(Object.hasOwn(axisIndex,axis));
          const interval=diagnostic.directionBounds[axisIndex[axis]],kind=classifyParentDirectionInterval(interval);
          counts[kind]=(counts[kind]??0)+1;axisCounts[axis]=(axisCounts[axis]??0)+1;
          return {axis,kind,interval};
        })??[];
        queries.push({t0,t1,status:bound.status,reason:bound.reason,parentDiagnostic:diagnostic??null,axes});
        return bound;
      }});
    assert.deepEqual(classification,row.classification,'Diagnostics must not change classification or query budget');
    return {pixel:[row.x,row.y],classification,queries};
  });
  return {version:1,archiveSha256,sourceArchives:f.sourceArchives,rows,counts,axisCounts,
    queryCount:rows.reduce((n,r)=>n+r.queries.length,0),
    scope:'CPU replay of existing GPU rays; enclosure-domain diagnostics only, not GPU field certification, physical crossing proof or performance',
    gpuExecuted:false,classificationUnchanged:true,fieldCertified:false,fpsAccepted:false};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const report=analyzeArchivedParentDomains();
  if(process.argv[2])writeFileSync(resolve(process.argv[2]),JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({rays:report.rows.length,queries:report.queryCount,counts:report.counts,axes:report.axisCounts}));
}
