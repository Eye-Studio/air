import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createWaterTriangleNearestSource} from '../shaders/webgpu/water-triangle-nearest.mjs';
import {waterGeneratedSurfaceMeshSource,createWaterSurfaceVertexSource} from '../shaders/webgpu/water-surface-vertex.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';
import {instrumentTriangleNearestWork} from '../engine/water/triangle-traversal-diagnostics.mjs';
import {createCascadeReflectionAdmissionQuerySource} from '../shaders/webgpu/water-cascade-reflection-admission.mjs';

const HISTORICAL=
  'eac032326a252b7708a78e82de5e56c75cc966a714a87a836e79f65566704ad9';

/** Independent inverse: exact reverse of the three unique work seams. */
function restoreTriangleNearestWork(source){
  for(const [before,after] of [
    ['result.pad+=1.0;let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}',
      'let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}'],
    ['result.pad2+=1.0;var hit=waterTriangleNearestCandidate(origin,direction,points[0],points[1],points[2],tMax);',
      'var hit=waterTriangleNearestCandidate(origin,direction,points[0],points[1],points[2],tMax);'],
    ['if(found){best.visits=result.visits;best.tested=result.tested;best.pad=result.pad;best.pad2=result.pad2;return best;}',
      'if(found){best.visits=result.visits;best.tested=result.tested;return best;}'],
  ]){
    if(source.split(before).length!==2)throw Error('triangle nearest work inverse seam');
    source=source.replace(before,after);
  }
  return source;
}

const defaultSource=createWaterTriangleNearestSource();
const defaultNearest=extractUniqueFunction(defaultSource,'waterTriangleNearest');

test('default factory route is not instrumented',()=>{
  assert.doesNotMatch(defaultNearest,/result\.pad\+=1\.0|result\.pad2\+=1\.0|best\.pad=result\.pad/);
  assert.equal(createHash('sha256').update(defaultNearest).digest('hex'),HISTORICAL);
  assert.equal(createWaterTriangleNearestSource({foldedSurface:false}),defaultSource);
  assert.equal(createWaterTriangleNearestSource({workDiagnostics:false}),defaultSource);
  assert.equal(createWaterTriangleNearestSource({workDiagnostics:true}),instrumentTriangleNearestWork(defaultSource));
  for(const value of [null,1,'true',{},[]])assert.throws(()=>createWaterTriangleNearestSource({workDiagnostics:value}),/work diagnostics/);
});

test('instrumentation inserts ordered pad then pad2 and copies both on best HIT',()=>{
  const instrumented=instrumentTriangleNearestWork(defaultSource);
  const nearest=extractUniqueFunction(instrumented,'waterTriangleNearest');
  const padAt=nearest.indexOf('result.pad+=1.0;let node=triangleNodes[at]');
  const pad2At=nearest.indexOf('result.pad2+=1.0;var hit=waterTriangleNearestCandidate');
  const bestAt=nearest.indexOf(
    'best.visits=result.visits;best.tested=result.tested;best.pad=result.pad;best.pad2=result.pad2;return best');
  assert.ok(padAt>=0);assert.ok(pad2At>padAt);assert.ok(bestAt>pad2At);
  // Node counter sits after empty-shape guards and before the node box test.
  assert.ok(nearest.lastIndexOf('if(shape.x==0u){return result;}',padAt)<padAt);
  assert.match(nearest,/result\.pad\+=1\.0;let node=triangleNodes\[at\];if\(!triangleIBox/);
  // Candidate counter is after the triangle AABB continue, not before it.
  const leafBox=nearest.lastIndexOf('if(!triangleIBox(origin,direction,lo,hi,tMax)){continue;}',pad2At);
  assert.ok(leafBox>=0&&leafBox<pad2At);
  assert.equal((nearest.match(/result\.pad\+=1\.0/g)||[]).length,1);
  assert.equal((nearest.match(/result\.pad2\+=1\.0/g)||[]).length,1);
  // Early returns still publish result (counters retained); only HIT best copies.
  assert.match(nearest,/if\(pending!=0u\)\{return result;\}/);
  assert.equal((nearest.match(/best\.pad=result\.pad;best\.pad2=result\.pad2/g)||[]).length,1);
  // ABI / distance / state fields unchanged outside the three seams.
  assert.match(instrumented,/point:vec3f, pad:f32, normal:vec3f, pad2:f32/);
  assert.doesNotMatch(nearest,/nodeRange|triangleRange/);
  assert.match(nearest,/waterTriangleNearestCandidate\(origin,direction,points\[0\],points\[1\],points\[2\],tMax\)/);
});

test('exact inverse restores full default source and historical nearest hash',()=>{
  const instrumented=instrumentTriangleNearestWork(defaultSource);
  assert.notEqual(instrumented,defaultSource);
  const restored=restoreTriangleNearestWork(instrumented);
  assert.equal(restored,defaultSource);
  assert.equal(createHash('sha256').update(extractUniqueFunction(restored,'waterTriangleNearest')).digest('hex'),
    HISTORICAL);
  assert.throws(()=>restoreTriangleNearestWork(defaultSource),/inverse seam/);
});

test('f32 can represent the max triangle work count exactly',()=>{
  assert.equal(Math.fround(65536),65536);
  assert.equal(Math.fround(4096),4096);
});

test('actual parent query defaults retain checkpoint WGSL hashes in both surface modes',()=>{
  for(const [foldedSurface,hash] of [[false,'698cfb7cad6963af027ae94c32033a21ba70127fbfd59a9f6858de70d2354130'],
    [true,'af733bef810533adc49527ea3d5868c5cfa046684d44c5575fc798757a3b8557']]){
    const plain=createCascadeReflectionAdmissionQuerySource({foldedSurface,nearestSurface:true});
    assert.equal(createHash('sha256').update(plain).digest('hex'),hash);
    assert.equal(plain,createCascadeReflectionAdmissionQuerySource({foldedSurface,nearestSurface:true,workDiagnostics:false}));
    assert.notEqual(plain,createCascadeReflectionAdmissionQuerySource({foldedSurface,nearestSurface:true,workDiagnostics:true}));
  }
  assert.throws(()=>createCascadeReflectionAdmissionQuerySource({workDiagnostics:true}),/work diagnostics/);
});

test('absent, duplicate and already-instrumented seams fail closed',()=>{
  assert.throws(()=>instrumentTriangleNearestWork(null),/source/);
  assert.throws(()=>instrumentTriangleNearestWork(''),/expected one authoritative waterTriangleNearest/);
  const once=instrumentTriangleNearestWork(defaultSource);
  assert.throws(()=>instrumentTriangleNearestWork(once),/already instrumented/);
  const missingBox=defaultNearest.replace(
    'let node=triangleNodes[at];if(!triangleIBox(origin,direction,node.lo,node.hi,tMax)){continue;}',
    'let node=triangleNodes[at];continue;');
  assert.throws(()=>instrumentTriangleNearestWork(defaultSource.replace(defaultNearest,missingBox)),/node box seam/);
  const dupCandidate=defaultNearest.replace(
    'var hit=waterTriangleNearestCandidate(origin,direction,points[0],points[1],points[2],tMax);',
    'var hit=waterTriangleNearestCandidate(origin,direction,points[0],points[1],points[2],tMax);\n'+
    '        var hit=waterTriangleNearestCandidate(origin,direction,points[0],points[1],points[2],tMax);');
  assert.throws(()=>instrumentTriangleNearestWork(defaultSource.replace(defaultNearest,dupCandidate)),/candidate seam/);
});

const validator=fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url));
const prefix=waterGeneratedSurfaceMeshSource+createWaterSurfaceVertexSource({generatedGeometry:true,triangleWitness:true});
test('optional Naga accepts instrumented nearest with pad/pad2 work counters',{skip:!existsSync(validator)},()=>{
  const code=prefix+instrumentTriangleNearestWork(createWaterTriangleNearestSource())+/* wgsl */`
@group(2) @binding(0) var<storage,read_write> output:array<WaterTriangleNearest>;
@compute @workgroup_size(1) fn main(){
  output[0]=waterTriangleNearest(0u,vec3f(.5,.25,.25),vec3f(0.0),
    vec3f(0.0,1.0,0.0),true,10.0,4096u,65536u);
}`;
  const result=spawnSync(validator,[],{input:code,encoding:'utf8',timeout:30000});
  assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
});
