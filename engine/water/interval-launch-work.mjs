import {extractUniqueFunction} from './wgsl-function-source.mjs';

/** Append-only child-clearance work twin of the exact interval-launch function.
 * Original `waterTriangleIntervalLaunch` bytes stay intact; counters do not
 * change predicates, budgets, or traversal order. Fail paths keep state=0. */

const STRUCT=/* wgsl */`struct TriangleIntervalLaunchWork {
  state:u32,visits:u32,tested:u32,nodeBoxes:u32,preciseCalls:u32,started:u32
}`;

const SIGNATURE=
  'fn waterTriangleIntervalLaunch(triangle:u32,uvBox:vec4f,direction:vec3f,outward:bool,\n'+
  '  tMax:f32,maxVisits:u32,maxTriangles:u32)->u32 {';
const SIGNATURE_WORK=
  'fn waterTriangleIntervalLaunchWork(triangle:u32,uvBox:vec4f,direction:vec3f,outward:bool,\n'+
  '  tMax:f32,maxVisits:u32,maxTriangles:u32)->TriangleIntervalLaunchWork {\n'+
  '  var work:TriangleIntervalLaunchWork;';

const STARTED_SEAM='  var stack:array<u32,32>;';
const STARTED_WORK='  work.started=1u;\n  var stack:array<u32,32>;';

const VISITS_SEAM='pending-=1u;let at=stack[pending];let shape=triangleVisibilityNodeShape(at);';
const VISITS_WORK='pending-=1u;work.visits+=1u;let at=stack[pending];let shape=triangleVisibilityNodeShape(at);';

const NODE_BOX_SEAM=
  'let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}';
const NODE_BOX_WORK=
  'work.nodeBoxes+=1u;let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}';

const TESTED_SEAM='tested+=1u;';
const TESTED_WORK='tested+=1u;work.tested=tested;';

const PRECISE_SEAM=
  'let hit=triangleIIntersect(origin,direction,points[0],points[1],points[2],tMax);';
const PRECISE_WORK=
  'work.preciseCalls+=1u;let hit=triangleIIntersect(origin,direction,points[0],points[1],points[2],tMax);';

const CLEAR_SEAM='if(pending==0u){return 1u;}';
const CLEAR_WORK='if(pending==0u){work.state=1u;return work;}';

const HIT_SEAM='if(hit!=1u){return hit;}';
const HIT_WORK='if(hit!=1u){work.state=hit;return work;}';

const SELECT_SEAM='return select(0u,1u,pending==0u);';
const SELECT_WORK='work.state=select(0u,1u,pending==0u);return work;';

const FAIL_SEAM='return 0u;';
const FAIL_WORK='return work;';
const FAIL_COUNT=13;

const MARKERS=[
  'TriangleIntervalLaunchWork',
  'waterTriangleIntervalLaunchWork',
  'work.started=1u',
  'work.visits+=1u',
  'work.nodeBoxes+=1u',
  'work.preciseCalls+=1u',
  'work.tested=tested',
];

function replaceExactUnique(text,seam,replacement,label){
  const parts=text.split(seam);
  if(parts.length!==2)throw Error(`interval launch work ${label} seam`);
  return parts.join(replacement);
}

function replaceExactCount(text,seam,replacement,count,label){
  const parts=text.split(seam);
  if(parts.length!==count+1)throw Error(`interval launch work ${label} seam`);
  return parts.join(replacement);
}

/** Instrument by appending a renamed work twin; keep the original function bytes. */
export function instrumentIntervalLaunchWork(source){
  if(typeof source!=='string')throw TypeError('interval launch work source');
  if(MARKERS.some(m=>source.includes(m)))throw Error('interval launch work already instrumented');
  const original=extractUniqueFunction(source,'waterTriangleIntervalLaunch');
  let work=original;
  work=replaceExactUnique(work,SIGNATURE,SIGNATURE_WORK,'signature');
  work=replaceExactUnique(work,STARTED_SEAM,STARTED_WORK,'started');
  work=replaceExactUnique(work,VISITS_SEAM,VISITS_WORK,'visits');
  work=replaceExactUnique(work,NODE_BOX_SEAM,NODE_BOX_WORK,'node box');
  work=replaceExactUnique(work,TESTED_SEAM,TESTED_WORK,'tested');
  work=replaceExactUnique(work,PRECISE_SEAM,PRECISE_WORK,'precise');
  work=replaceExactUnique(work,CLEAR_SEAM,CLEAR_WORK,'clear');
  work=replaceExactUnique(work,HIT_SEAM,HIT_WORK,'hit');
  work=replaceExactUnique(work,SELECT_SEAM,SELECT_WORK,'select');
  work=replaceExactCount(work,FAIL_SEAM,FAIL_WORK,FAIL_COUNT,'fail');
  return `${source}\n${STRUCT}\n${work}\n`;
}
