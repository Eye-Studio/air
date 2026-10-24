import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createWaterTriangleIntervalLaunchSource} from '../shaders/webgpu/water-triangle-interval-launch.mjs';
import {createWaterTriangleNearestSource} from '../shaders/webgpu/water-triangle-nearest.mjs';
import {createWaterTriangleLaunchSource} from '../shaders/webgpu/water-triangle-launch.mjs';
import {waterGeneratedSurfaceMeshSource,createWaterSurfaceVertexSource} from '../shaders/webgpu/water-surface-vertex.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';

const source=createWaterTriangleIntervalLaunchSource();
const launch=extractUniqueFunction(source,'waterTriangleIntervalLaunch');
const suffix=fn=>fn.slice(fn.indexOf('  var stack:array<u32,32>;'));

test('interval child shares nearest declarations and exact canonical traversal in both modes',()=>{
  for(const foldedSurface of [false,true]){
    const options={group:1,binding:0,foldedSurface};
    const code=createWaterTriangleIntervalLaunchSource(options);
    assert.ok(code.startsWith(createWaterTriangleNearestSource(options)));
    assert.equal(suffix(extractUniqueFunction(code,'waterTriangleIntervalLaunch')),
      suffix(extractUniqueFunction(createWaterTriangleLaunchSource(options),'waterTriangleLaunch')));
    const functions=[...code.matchAll(/\bfn (\w+)\(/g)].map(m=>m[1]);
    const structs=[...code.matchAll(/\bstruct (\w+)\s*\{/g)].map(m=>m[1]);
    assert.equal(functions.length,new Set(functions).size);
    assert.equal(structs.length,new Set(structs).size);
    assert.equal(extractUniqueFunction(code,'waterCascadeTriangleValid'),
      extractUniqueFunction(createWaterTriangleLaunchSource(options),'waterCascadeTriangleValid'));
  }
});

test('child accepts retained UV enclosure, never a rounded position or arbitrary skip',()=>{
  assert.match(launch,/triangle:u32,uvBox:vec4f,direction:vec3f,outward:bool,\s*tMax:f32,maxVisits:u32,maxTriangles:u32\)->u32/);
  assert.match(launch,/let u=OccupiedClipInterval\(uvBox.x,uvBox.y,1u\)/);
  assert.match(launch,/let v=OccupiedClipInterval\(uvBox.z,uvBox.w,1u\)/);
  assert.match(launch,/!triangleVisibilityFinite\(uvBox\)/);
  for(const guard of ['!occupiedIntervalAdmitted(u)','!occupiedIntervalAdmitted(v)',
    '!occupiedIntervalAdmitted(sum)','!(u.lo>0.0)','!(v.lo>0.0)','!(sum.hi<1.0)'])assert.ok(launch.includes(guard),guard);
  assert.match(launch,/let origin=triangleIVAdd\(triangleIVAdd\(a,triangleIVScale\(e1,u\)\),triangleIVScale\(e2,v\)\)/);
  assert.match(launch,/if\(!triangleIVValid\(origin\)\)\{return 0u;\}/);
  assert.doesNotMatch(launch,/witness|bary|midpoint|triangleIAffine|epsilon|tMin|knownOrigin|skipTriangle|position:vec3f|0\.5/);
  assert.equal((launch.match(/candidate==triangle/g)||[]).length,1);
});

test('parent geometry is bounds checked and exactly authenticated before signed launch',()=>{
  for(const guard of ['!triangleVisibilityInfoValid()',
    'triangleInfo.vertexCount!=generatedMesh.vertexCount',
    'generatedMesh.vertexCount>arrayLength(&generatedVertices)',
    'generatedMesh.vertexCount>arrayLength(&basePositions)',
    'arrayLength(&generatedIndices)%3u!=0u',
    'triangleInfo.triangleCount!=arrayLength(&generatedIndices)/3u',
    'triangle>=triangleInfo.triangleCount','id>=triangleInfo.vertexCount',
    'triangleIndices[at]!=id','vertex.position.w!=1.0',
    '!triangleVisibilityFinite(vertex.position)','!triangleVisibilityFinite(vertex.normalJac)',
    'any(vertex.position!=generatedVertices[id].position)',
    'any(vertex.normalJac!=generatedVertices[id].normalJac)',
    '!waterCascadeTriangleValid(launch[0],launch[1],launch[2])'])assert.ok(launch.includes(guard),guard);
  assert.ok(launch.indexOf('triangle>=triangleInfo.triangleCount')<launch.indexOf('generatedIndices[at]'));
  assert.ok(launch.indexOf('id>=triangleInfo.vertexCount')<launch.indexOf('let vertex=triangleVertices[id]'));
  const canonical=extractUniqueFunction(createWaterTriangleLaunchSource(),'waterTriangleLaunch');
  const determinant=fn=>fn.slice(fn.indexOf('  let a=triangleIVExact'),fn.indexOf('  let origin='));
  assert.equal(determinant(launch),determinant(canonical));
});

test('finite segment, direction, budgets, ambiguity and exhaustion stay fail-closed',()=>{
  for(const guard of ['!all(abs(direction)<=vec3f(1.0))','abs(dot(direction,direction)-1.0)>1e-4',
    '!(tMax>0.0)','tMax>1e6','maxVisits==0u','maxVisits>4096u',
    'maxTriangles==0u','maxTriangles>65536u',
    'if(tested>=maxTriangles){return 0u;}','if(shape.x==0u){return 0u;}',
    'if(hit!=1u){return hit;}','return select(0u,1u,pending==0u);'])assert.ok(launch.includes(guard),guard);
  assert.match(launch,/triangleIIntersect\(origin,direction,points\[0\],points\[1\],points\[2\],tMax\)/);
  assert.match(launch,/triangleIBox\(origin,direction,node.lo,node.hi,tMax\)/);
});

test('factory validates mode and bindings and preserves default and relocated contracts',()=>{
  assert.equal(source,createWaterTriangleIntervalLaunchSource({group:1,binding:0,foldedSurface:false}));
  for(const bad of [null,1,'true',{},[]])assert.throws(()=>createWaterTriangleIntervalLaunchSource({foldedSurface:bad}),/surface mode/);
  for(const bad of [-1,.5,NaN,Infinity,0x100000000]){
    assert.throws(()=>createWaterTriangleIntervalLaunchSource({group:bad}),/bindings/);
    assert.throws(()=>createWaterTriangleIntervalLaunchSource({binding:bad}),/bindings/);
  }
  assert.throws(()=>createWaterTriangleIntervalLaunchSource({binding:0xfffffffd}),/bindings/);
  const code=createWaterTriangleIntervalLaunchSource({group:3,binding:7,foldedSurface:true});
  assert.match(code,/@group\(3\) @binding\(7\)/);
  assert.match(code,/@group\(3\) @binding\(10\)/);
});

const validator=fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url));
const prefix=waterGeneratedSurfaceMeshSource+createWaterSurfaceVertexSource({generatedGeometry:true,triangleWitness:true});
for(const [name,options] of [['default',{}],['folded',{foldedSurface:true}],['relocated',{group:3,binding:7,foldedSurface:true}]]){
  test(`actual Naga validates ${name} nearest-to-interval-child source`,{skip:!existsSync(validator)},()=>{
    const code=prefix+createWaterTriangleIntervalLaunchSource(options)+/* wgsl */`
@group(2) @binding(0) var<storage,read_write> output:array<u32>;
@compute @workgroup_size(1) fn main(){
  let hit=waterTriangleNearest(0u,vec3f(.5,.25,.25),vec3f(0.0),
    vec3f(0.0,1.0,0.0),true,10.0,4096u,65536u);
  if(hit.state!=2u){output[0]=0u;return;}
  output[0]=waterTriangleIntervalLaunch(hit.triangle,vec4f(hit.u,hit.v),
    vec3f(0.0,-1.0,0.0),false,10.0,4096u,65536u);
}`;
    const result=spawnSync(validator,[],{input:code,encoding:'utf8',timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
  });
}
