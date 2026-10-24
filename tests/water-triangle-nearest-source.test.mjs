import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createWaterTriangleNearestSource} from '../shaders/webgpu/water-triangle-nearest.mjs';
import {createWaterTriangleLaunchSource} from '../shaders/webgpu/water-triangle-launch.mjs';
import {createTriangleVisibilityCommonSource} from '../shaders/webgpu/water-triangle-visibility.mjs';
import {createWaterRasterWitnessSource} from '../shaders/webgpu/water-raster-witness.mjs';
import {waterGeneratedSurfaceMeshSource,createWaterSurfaceVertexSource} from '../shaders/webgpu/water-surface-vertex.mjs';
import {triangleLaunchIntervalSource} from '../engine/water/triangle-launch-interval.mjs';
import {extractUniqueFunction,extractUniqueStruct} from '../engine/water/wgsl-function-source.mjs';

const source=createWaterTriangleNearestSource();
const nearest=extractUniqueFunction(source,'waterTriangleNearest');
const candidate=extractUniqueFunction(source,'waterTriangleNearestCandidate');
const launch=extractUniqueFunction(createWaterTriangleLaunchSource(),'waterTriangleLaunch');
const canonicalIntersect=extractUniqueFunction(triangleLaunchIntervalSource,'triangleIIntersect');
const compact=s=>s.replace(/\s+/g,'');

test('nearest ABI is 80 bytes with explicit interval lanes and aligned approximate vectors',()=>{
  assert.equal(compact(extractUniqueStruct(source,'WaterTriangleNearest')),compact(`
    struct WaterTriangleNearest {
      state:u32,triangle:u32,visits:u32,tested:u32,
      distance:vec2f,u:vec2f,v:vec2f,
      point:vec3f,pad:f32,normal:vec3f,pad2:f32,
    }`));
  assert.match(nearest,/triangle:u32,bary:vec3f,position:vec3f,direction:vec3f,outward:bool,\s*tMax:f32,maxVisits:u32,maxTriangles:u32\)->WaterTriangleNearest/);
});

test('shared records, interval arithmetic and raster authentication remain canonical',()=>{
  for(const foldedSurface of [false,true]){
    const options={group:1,binding:0,foldedSurface};
    const code=createWaterTriangleNearestSource(options);
    assert.ok(code.startsWith(createTriangleVisibilityCommonSource(options)
      +createWaterRasterWitnessSource({includeTrianglePrimitive:false,foldedSurface})
      +triangleLaunchIntervalSource));
    for(const name of ['waterCascadeTriangleValid','waterRasterWitness','triangleVisibilityInfoValid',
      'triangleVisibilityNodeShape','triangleIIntersect','occupiedIntervalDividePositive']){
      assert.equal((code.match(new RegExp(`fn ${name}\\(`,'g'))||[]).length,1,name);
    }
  }
  // This comparison covers every input, mesh identity, interior barycentric,
  // signed launch and affine-origin guard, not just selected regex fragments.
  const preamble=fn=>fn.slice(fn.indexOf('  if(!all'),fn.indexOf('  //'));
  assert.equal(preamble(nearest).replaceAll('return result;','return 0u;'),preamble(launch));
  assert.doesNotMatch(nearest,/epsilon|tMin|knownOrigin|skipTriangle|origin\s*\+\s*direction/);
  assert.equal((nearest.match(/candidate==triangle/g)||[]).length,1);
});

test('crossing numerators and conservative miss predicates match canonical launch exactly',()=>{
  const numerators=fn=>fn.slice(fn.indexOf('  let base='),fn.indexOf('  if(!occupiedIntervalAdmitted(u)'));
  assert.equal(numerators(candidate).replaceAll('return result;','return 0u;'),numerators(canonicalIntersect));
  assert.ok(candidate.includes('u.hi<0.0||v.hi<0.0||w.hi<0.0||distance.hi<=0.0||far.lo>=0.0'));
  assert.ok(candidate.includes('u.lo>=0.0&&v.lo>=0.0&&w.lo>=0.0&&distance.lo>0.0&&far.hi<0.0'));
  for(const [interval,numerator] of [['ti','distance'],['ui','u'],['vi','v']]){
    assert.ok(candidate.includes(`let ${interval}=occupiedIntervalDividePositive(${numerator},determinant)`));
    assert.ok(candidate.includes(`occupiedIntervalAdmitted(${interval})`));
  }
  assert.match(candidate,/ti.lo>0.0&&ti.hi<tMax/);
  assert.match(candidate,/result.distance=vec2f\(ti.lo,ti.hi\)/);
  assert.match(candidate,/result.u=vec2f\(ui.lo,ui.hi\);result.v=vec2f\(vi.lo,vi.hi\)/);
});

test('nearest is strictly disjoint, never first-hit, and fails closed on every unfinished traversal',()=>{
  assert.match(nearest,/if\(hit.state==0u\)\{return result;\}/);
  assert.match(nearest,/if\(hit.distance.y<best.distance.x\)\{best=hit;\}/);
  assert.match(nearest,/else if\(!\(best.distance.y<hit.distance.x\)\)\{return result;\}/);
  assert.match(nearest,/if\(result.tested>=maxTriangles\)\{return result;\}/);
  assert.match(nearest,/if\(shape.x==0u\)\{return result;\}/);
  assert.match(nearest,/if\(pending\+4u>32u\|\|node.first>=at\|\|at-node.first<4u\)\{return result;\}/);
  assert.match(nearest,/if\(pending!=0u\)\{return result;\}/);
  const completion=nearest.indexOf('if(pending!=0u)');
  assert.ok(nearest.indexOf('return best;')>completion);
  assert.ok(nearest.indexOf('result.state=1u')>completion);
  assert.doesNotMatch(nearest.slice(0,completion),/result.state\s*=|return hit;|return best;/);
  assert.match(nearest,/result.visits\+=1u/);
  assert.match(nearest,/best.visits=result.visits;best.tested=result.tested/);
  // Retain the original finite range for every candidate; no nearest-bound
  // pruning can hide an overlapping, uncertain or invalid later triangle.
  assert.match(nearest,/triangleIBox\(origin,direction,node.lo,node.hi,tMax\)/);
  assert.match(nearest,/waterTriangleNearestCandidate\(origin,direction,points\[0\],points\[1\],points\[2\],tMax\)/);
});

test('nearest traversal retains the exact function after rejected distance-pruning review',()=>{
  assert.equal(createHash('sha256').update(nearest).digest('hex'),
    'eac032326a252b7708a78e82de5e56c75cc966a714a87a836e79f65566704ad9');
  assert.doesNotMatch(nearest,/nodeRange|triangleRange/);
  const box=extractUniqueFunction(triangleLaunchIntervalSource,'triangleIBox');
  assert.match(box,/if\(enter>exit\)\{return false;\}/);
  assert.match(box,/if\(!occupiedIntervalAdmitted\(lower\)\|\|!occupiedIntervalAdmitted\(upper\)\)\{return true;\}/);
});

test('factory validates bindings and mode, and folded mode is explicit',()=>{
  assert.equal(source,createWaterTriangleNearestSource({group:1,binding:0,foldedSurface:false}));
  for(const bad of [null,1,'true',{},[]])assert.throws(()=>createWaterTriangleNearestSource({foldedSurface:bad}),/surface mode/);
  for(const bad of [-1,0.5,NaN,Infinity,0x100000000]){
    assert.throws(()=>createWaterTriangleNearestSource({group:bad}),/bindings/);
    assert.throws(()=>createWaterTriangleNearestSource({binding:bad}),/bindings/);
  }
  assert.throws(()=>createWaterTriangleNearestSource({binding:0xfffffffd}),/bindings/);
  const relocated=createWaterTriangleNearestSource({group:3,binding:7,foldedSurface:true});
  assert.match(relocated,/@group\(3\) @binding\(7\)/);
  assert.match(relocated,/@group\(3\) @binding\(10\)/);
  assert.equal(extractUniqueFunction(relocated,'waterCascadeTriangleValid'),
    extractUniqueFunction(createWaterTriangleLaunchSource({foldedSurface:true}),'waterCascadeTriangleValid'));
});

const validator=fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url));
const prefix=waterGeneratedSurfaceMeshSource+createWaterSurfaceVertexSource({generatedGeometry:true,triangleWitness:true});
for(const [name,options] of [['default',{}],['folded',{foldedSurface:true}],['relocated',{group:3,binding:7,foldedSurface:true}]]){
  test(`actual Naga validates ${name} nearest source and full storage result`,{skip:!existsSync(validator)},()=>{
    const code=prefix+createWaterTriangleNearestSource(options)+/* wgsl */`
@group(2) @binding(0) var<storage,read_write> output:array<WaterTriangleNearest>;
@compute @workgroup_size(1) fn main(){
  output[0]=waterTriangleNearest(0u,vec3f(.5,.25,.25),vec3f(0.0),
    vec3f(0.0,1.0,0.0),true,10.0,4096u,65536u);
}`;
    const result=spawnSync(validator,[],{input:code,encoding:'utf8',timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
  });
}
