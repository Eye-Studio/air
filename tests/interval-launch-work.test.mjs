import test from 'node:test';
import assert from 'node:assert/strict';
import {createWaterTriangleIntervalLaunchSource} from '../shaders/webgpu/water-triangle-interval-launch.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';
import {instrumentIntervalLaunchWork} from '../engine/water/interval-launch-work.mjs';

/** Independent inverse: exact reverse of the unique work seams, no hash pin. */
function restoreIntervalLaunchWork(fn){
  for(const [before,after] of [
    ['work.state=select(0u,1u,pending==0u);return work;','return select(0u,1u,pending==0u);'],
    ['if(hit!=1u){work.state=hit;return work;}','if(hit!=1u){return hit;}'],
    ['if(pending==0u){work.state=1u;return work;}','if(pending==0u){return 1u;}'],
    ['work.preciseCalls+=1u;let hit=triangleIIntersect(origin,direction,points[0],points[1],points[2],tMax);',
      'let hit=triangleIIntersect(origin,direction,points[0],points[1],points[2],tMax);'],
    ['tested+=1u;work.tested=tested;','tested+=1u;'],
    ['work.nodeBoxes+=1u;let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}',
      'let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}'],
    ['pending-=1u;work.visits+=1u;let at=stack[pending];let shape=triangleVisibilityNodeShape(at);',
      'pending-=1u;let at=stack[pending];let shape=triangleVisibilityNodeShape(at);'],
    ['  work.started=1u;\n  var stack:array<u32,32>;','  var stack:array<u32,32>;'],
  ]){
    if(fn.split(before).length!==2)throw Error('interval launch work inverse seam');
    fn=fn.replace(before,after);
  }
  const failParts=fn.split('return work;');
  if(failParts.length!==14)throw Error('interval launch work inverse fail seam');
  fn=failParts.join('return 0u;');
  const signature=
    'fn waterTriangleIntervalLaunchWork(triangle:u32,uvBox:vec4f,direction:vec3f,outward:bool,\n'+
    '  tMax:f32,maxVisits:u32,maxTriangles:u32)->TriangleIntervalLaunchWork {\n'+
    '  var work:TriangleIntervalLaunchWork;';
  const restored=
    'fn waterTriangleIntervalLaunch(triangle:u32,uvBox:vec4f,direction:vec3f,outward:bool,\n'+
    '  tMax:f32,maxVisits:u32,maxTriangles:u32)->u32 {';
  if(fn.split(signature).length!==2)throw Error('interval launch work inverse signature');
  return fn.replace(signature,restored);
}

const defaultSource=createWaterTriangleIntervalLaunchSource();
const defaultLaunch=extractUniqueFunction(defaultSource,'waterTriangleIntervalLaunch');

test('instrumentation retains exact original function bytes',()=>{
  const instrumented=instrumentIntervalLaunchWork(defaultSource);
  assert.equal(extractUniqueFunction(instrumented,'waterTriangleIntervalLaunch'),defaultLaunch);
  assert.ok(instrumented.startsWith(defaultSource));
  assert.match(instrumented,/struct TriangleIntervalLaunchWork \{\s*state:u32,visits:u32,tested:u32,nodeBoxes:u32,preciseCalls:u32,started:u32\s*\}/);
  assert.equal(instrumented.indexOf(defaultLaunch),defaultSource.indexOf(defaultLaunch));
});

test('placements: started before stack, visits at pop, nodeBoxes/precise/tested seams',()=>{
  const work=extractUniqueFunction(instrumentIntervalLaunchWork(defaultSource),'waterTriangleIntervalLaunchWork');
  const startedAt=work.indexOf('work.started=1u;\n  var stack:array<u32,32>;');
  const visitsAt=work.indexOf('pending-=1u;work.visits+=1u;let at=stack[pending]');
  const nodeAt=work.indexOf('work.nodeBoxes+=1u;let node=triangleNodes[at];if(!triangleIBox');
  const testedAt=work.indexOf('tested+=1u;work.tested=tested;');
  const preciseAt=work.indexOf('work.preciseCalls+=1u;let hit=triangleIIntersect');
  assert.ok(startedAt>=0);
  assert.ok(work.lastIndexOf('if(!triangleIVValid(origin)){return work;}',startedAt)<startedAt);
  assert.ok(visitsAt>startedAt);
  assert.ok(nodeAt>visitsAt);
  assert.ok(work.lastIndexOf('if(shape.x==0u){return work;}',nodeAt)<nodeAt);
  assert.ok(testedAt>nodeAt);
  assert.ok(preciseAt>testedAt);
  assert.ok(work.lastIndexOf('if(!triangleIBox(origin,direction,lo,hi,tMax)){continue;}',preciseAt)<preciseAt);
  assert.equal((work.match(/work\.started=1u/g)||[]).length,1);
  assert.equal((work.match(/work\.visits\+=1u/g)||[]).length,1);
  assert.equal((work.match(/work\.nodeBoxes\+=1u/g)||[]).length,1);
  assert.equal((work.match(/work\.tested=tested/g)||[]).length,1);
  assert.equal((work.match(/work\.preciseCalls\+=1u/g)||[]).length,1);
  assert.equal((work.match(/return work;/g)||[]).length,16);
  assert.match(work,/if\(pending==0u\)\{work\.state=1u;return work;\}/);
  assert.match(work,/if\(hit!=1u\)\{work\.state=hit;return work;\}/);
  assert.match(work,/work\.state=select\(0u,1u,pending==0u\);return work;/);
  assert.doesNotMatch(work,/return 0u;|return 1u;|return hit;|return select/);
});

test('strict inverse restores original function without repinning',()=>{
  const instrumented=instrumentIntervalLaunchWork(defaultSource);
  const work=extractUniqueFunction(instrumented,'waterTriangleIntervalLaunchWork');
  assert.equal(restoreIntervalLaunchWork(work),defaultLaunch);
  assert.throws(()=>restoreIntervalLaunchWork(defaultLaunch),/inverse/);
});

test('absent, duplicate and already-instrumented seams fail closed',()=>{
  assert.throws(()=>instrumentIntervalLaunchWork(null),/source/);
  assert.throws(()=>instrumentIntervalLaunchWork(''),/expected one authoritative waterTriangleIntervalLaunch/);
  const once=instrumentIntervalLaunchWork(defaultSource);
  assert.throws(()=>instrumentIntervalLaunchWork(once),/already instrumented/);
  const missingBox=defaultLaunch.replace(
    'let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}',
    'let node=triangleNodes[at];continue;');
  assert.throws(()=>instrumentIntervalLaunchWork(defaultSource.replace(defaultLaunch,missingBox)),/node box seam/);
  const dupPop=defaultLaunch.replace(
    'pending-=1u;let at=stack[pending];let shape=triangleVisibilityNodeShape(at);',
    'pending-=1u;let at=stack[pending];let shape=triangleVisibilityNodeShape(at);\n'+
    '    pending-=1u;let at=stack[pending];let shape=triangleVisibilityNodeShape(at);');
  assert.throws(()=>instrumentIntervalLaunchWork(defaultSource.replace(defaultLaunch,dupPop)),/visits seam/);
});
