import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {checkRetainedRadialReferenceError} from './radial-reference-error-retained.mjs';
import {boundHistoricalPackedMotion} from '../tests/helpers/lod-f32-reference-history.mjs';

/** F64 diagnostic of the exact-reference affine numerator, not a certificate. */
export function classifyReferenceTurn(c){
  const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
  const radial=c.cameraPosition.map((x,i)=>x-c.bodyCenter[i]);
  const length=Math.hypot(...radial),up=radial.map(x=>x/length);
  const delta=c.origin.map((x,i)=>x-c.cameraPosition[i]);
  const vertical=dot(delta,up),speed=dot(c.direction,up);
  const intercept=[c.bodyRadius+c.cameraHeight+vertical,...delta.map((x,i)=>x-up[i]*vertical)];
  const velocity=[speed,...c.direction.map((x,i)=>x-up[i]*speed)];
  const a=dot(intercept,velocity),b=dot(velocity,velocity);
  const first=a+b*c.t0,last=a+b*c.t1;
  const guard=256*Number.EPSILON*(1+intercept.reduce((s,x,i)=>s+Math.abs(x*velocity[i]),0)+b*c.t1);
  if(![length,a,b,first,last,guard].every(Number.isFinite)||!(length>0)||!(b>0))return 'ambiguous';
  if(first < -guard && last > guard)return 'turning';
  if(first>guard&&last>guard||first < -guard&&last < -guard)return 'sameSign';
  return 'ambiguous';
}

export function diagnoseRetainedReferenceTurns(){
  const checked=checkRetainedRadialReferenceError();
  const evidence=loadRocketEvidence(new URL('../docs/evidence/radial-gpu-bounds-20261112/',import.meta.url),[]);
  const contexts=JSON.parse(evidence.blob(evidence.archive.cases.radial.files['probe/contexts.json']));
  const counts={turning:0,sameSign:0,ambiguous:0};
  for(const c of contexts){
    if(boundHistoricalPackedMotion(c).reason==='reference-sign-crossing')counts[classifyReferenceTurn(c)]++;
  }
  assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),checked.historicalMotionCoverage.fallbacks['reference-sign-crossing']);
  return {counts,sourceArchive:evidence.manifest.sha256,
    scope:'Offline F64 reference diagnosis with engineering sign guard; not continuous GPU/root/normal/runtime or FPS admission'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  console.log(JSON.stringify(diagnoseRetainedReferenceTurns(),null,2));
