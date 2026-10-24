import {extractUniqueFunction} from './wgsl-function-source.mjs';

/** Node-box and post-box candidate counters reuse unused WaterTriangleNearest
 * pad/pad2 f32 lanes. ABI stays 80 bytes. Counts stay <=65536 so they remain
 * exact in f32 (maxVisits<=4096, maxTriangles<=65536). No pruning/budgets. */

const NODE_BOX_SEAM=
  'let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}';
const NODE_BOX_WORK=
  'result.pad+=1.0;let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}';

const CANDIDATE_SEAM=
  'var hit=waterTriangleNearestCandidate(origin,direction,points[0],points[1],points[2],tMax);';
const CANDIDATE_WORK=
  'result.pad2+=1.0;var hit=waterTriangleNearestCandidate(origin,direction,points[0],points[1],points[2],tMax);';

const BEST_SEAM=
  'if(found){best.visits=result.visits;best.tested=result.tested;return best;}';
const BEST_WORK=
  'if(found){best.visits=result.visits;best.tested=result.tested;best.pad=result.pad;best.pad2=result.pad2;return best;}';

const MARKERS=['result.pad+=1.0','result.pad2+=1.0','best.pad=result.pad'];

function replaceExactUnique(text,seam,replacement,label){
  const parts=text.split(seam);
  if(parts.length!==2)throw Error(`triangle nearest work ${label} seam`);
  return parts.join(replacement);
}

/** Instrument waterTriangleNearest in a full WGSL source. Early `return result`
 * paths already carry pad/pad2; HIT best copies them with visits/tested. */
export function instrumentTriangleNearestWork(source){
  if(typeof source!=='string')throw TypeError('triangle nearest work source');
  const nearest=extractUniqueFunction(source,'waterTriangleNearest');
  if(MARKERS.some(m=>nearest.includes(m)))throw Error('triangle nearest work already instrumented');
  let work=nearest;
  work=replaceExactUnique(work,NODE_BOX_SEAM,NODE_BOX_WORK,'node box');
  work=replaceExactUnique(work,CANDIDATE_SEAM,CANDIDATE_WORK,'candidate');
  work=replaceExactUnique(work,BEST_SEAM,BEST_WORK,'best copy');
  const parts=source.split(nearest);
  if(parts.length!==2)throw Error('triangle nearest work function seam');
  return parts.join(work);
}
