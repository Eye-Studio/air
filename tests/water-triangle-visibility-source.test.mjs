import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {triangleVisibilityLeavesSource as leaves,triangleVisibilityParentsSource as parents,createTriangleVisibilityQuerySource}
  from '../shaders/webgpu/water-triangle-visibility.mjs';
import {waterCascadeGeometrySource} from '../engine/water/spectral-cascade-geometry.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';
import {createWaterSurfaceVisibilityQuerySource} from '../shaders/webgpu/water-surface-visibility.mjs';
import {WATER_TRIANGLE_CLUSTER_SIZE} from '../engine/water/triangle-visibility-contract.mjs';

const query=createTriangleVisibilityQuerySource()+/* wgsl */`
@group(0) @binding(4) var<storage,read_write> output:array<u32>;
@compute @workgroup_size(1) fn main(){
 output[0]=triangleVisibilityOcclusion(vec3f(0.0,1.0,0.0),vec3f(0.0,-1.0,0.0),0.0,10.0,4096u,65536u);
}`;
test('indexed query reuses actual triangle/slab primitives and has no launch skipping',()=>{
  const shared=createWaterSurfaceVisibilityQuerySource({includeMesh:false});
  for(const name of ['waterVisibilityBox','waterVisibilityTriangle'])
    assert.ok(query.includes(extractUniqueFunction(shared,name)));
  assert.doesNotMatch(query,/launchTriangle|waterSurfaceVertex\(/);
  assert.match(query,/if\(tested>=maxTriangles\)\{return 0u;\}/);
  assert.match(query,/return select\(0u,1u,pending==0u\)/);
  assert.match(query,/node.first!=childOffset\+\(at-offset\)\*4u/);
});
test('query binding routing validates without coercion',()=>{
  assert.match(createTriangleVisibilityQuerySource({group:2,binding:6}),/@group\(2\) @binding\(9\) var<uniform>/);
  for(const value of [-1,NaN,Infinity,1.5,'1']){
    assert.throws(()=>createTriangleVisibilityQuerySource({group:value}));
    assert.throws(()=>createTriangleVisibilityQuerySource({binding:value}));
  }
  assert.throws(()=>createTriangleVisibilityQuerySource({binding:0xfffffffd}));
});

test('tree leaves use the authoritative projected triangle predicate',()=>{
  assert.ok(leaves.includes(extractUniqueFunction(waterCascadeGeometrySource,'waterCascadeTriangleValid')));
  assert.match(leaves,/let first=leaf\*WATER_TRIANGLE_CLUSTER_SIZE/);
  for(const source of [leaves,parents,query])assert.ok(source.includes(`const WATER_TRIANGLE_CLUSTER_SIZE:u32=${WATER_TRIANGLE_CLUSTER_SIZE}u;`));
  assert.match(leaves,/triangleNodes\[leaf\]=triangleVisibilityInvalid\(\)/);
  assert.ok(leaves.indexOf('a>=triangleInfo.vertexCount')<leaves.indexOf('let va=triangleVertices[a]'));
  assert.match(leaves,/va.position.w!=1.0/);
  assert.match(leaves,/triangleVisibilityFinite\(va.normalJac\)/);
  assert.match(leaves,/if\(first>=triangleInfo.triangleCount\)/);
});

test('parent nodes propagate invalid children and do not union padding bounds',()=>{
  assert.match(parents,/if\(node.kind==0u\)\{return;\}/);
  assert.match(parents,/if\(node.kind==0x40000000u\)\{continue;\}/);
  assert.match(parents,/if\(!occupied\)/);
  assert.match(parents,/TriangleVisibilityNode\(lo,0x80000000u,hi,first\)/);
  assert.doesNotMatch(leaves+parents,/workgroupBarrier|textureSample/);
});

const validator=fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url));
for(const [name,source] of Object.entries({leaves,parents,query})){
  test(`${name} passes Naga validation`,{skip:!existsSync(validator)},()=>{
    const result=spawnSync(validator,[],{input:source,encoding:'utf8',timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
  });
}
test('validator rejects deliberately broken tree source',{skip:!existsSync(validator)},()=>{
  const source=leaves.replace('let first=leaf*WATER_TRIANGLE_CLUSTER_SIZE;','let first=missingLeaf*WATER_TRIANGLE_CLUSTER_SIZE;');
  assert.notEqual(source,leaves);
  const result=spawnSync(validator,[],{input:source,encoding:'utf8',timeout:30000});
  assert.ifError(result.error);assert.notEqual(result.status,0);assert.match(result.stdout+result.stderr,/missingLeaf/);
});
