import test from 'node:test';
import assert from 'node:assert/strict';
import {triangleLaunchIntervalSource} from '../engine/water/triangle-launch-interval.mjs';
import {createTrianglePreparedBoxSource,prepareTriangleQuerySource} from './triangle-prepared-box-candidate.mjs';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createWaterTriangleNearestSource} from '../shaders/webgpu/water-triangle-nearest.mjs';
import {waterGeneratedSurfaceMeshSource,createWaterSurfaceVertexSource} from '../shaders/webgpu/water-surface-vertex.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';
import {preparedBoxCases,restorePreparedQuery} from './triangle-prepared-box-fixture.mjs';
const preparedSource=triangleLaunchIntervalSource+createTrianglePreparedBoxSource(triangleLaunchIntervalSource);
test('prepared offsets remove only the already-certified origin admission',()=>{
  const a=extractUniqueFunction(triangleLaunchIntervalSource,'triangleSlabOffsets');
  const b=extractUniqueFunction(preparedSource,'triangleSlabOffsetsPrepared');
  assert.equal(b.replace('fn triangleSlabOffsetsPrepared(','fn triangleSlabOffsets(')
    .replace('if(occupiedClipNormalOrZeroBits','if(occupiedIntervalAdmitted(o)&&occupiedClipNormalOrZeroBits'),a);
});
test('prepared box preserves axis-local admission before zero test and unchanged division',()=>{
  const box=extractUniqueFunction(preparedSource,'triangleIBoxPrepared');
  assert.ok(box.indexOf('if((flags&1u)==0u)')<box.indexOf('if((flags&4u)!=0u)'));
  assert.match(box,/if\(\(flags&2u\)!=0u\)/);
  assert.match(box,/triangleSlabDivide\(near,far,ray.absoluteDirection\[axis\]\)/);
  assert.doesNotMatch(box,/reciprocal|best|nodeRange|triangleRange/);
});

test('diagnostic query restores the exact historical nearest function without repinning',()=>{
  const candidate=prepareTriangleQuerySource(createWaterTriangleNearestSource());
  const nearest=extractUniqueFunction(candidate,'waterTriangleNearest');
  assert.equal(createHash('sha256').update(restorePreparedQuery(nearest)).digest('hex'),
    'eac032326a252b7708a78e82de5e56c75cc966a714a87a836e79f65566704ad9');
});
const validator=fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url));
for(const foldedSurface of [false,true])test(`diagnostic prepared query Naga folded=${foldedSurface}`,{skip:!existsSync(validator)&&'Naga unavailable'},()=>{
  const ordinary=createWaterTriangleNearestSource({foldedSurface});
  const code=waterGeneratedSurfaceMeshSource+createWaterSurfaceVertexSource({generatedGeometry:true,triangleWitness:true})
    +prepareTriangleQuerySource(ordinary.replace(triangleLaunchIntervalSource,preparedSource));
  const result=spawnSync(validator,[],{input:code,encoding:'utf8'});
  assert.equal(result.status,0,result.stdout+result.stderr);
});
test('assembly rejects missing seams and query inverse restores all original bytes',()=>{
  assert.throws(()=>createTrianglePreparedBoxSource(''),/expected one authoritative triangleSlabOffsets/);
  assert.throws(()=>prepareTriangleQuerySource(''),/seam/);
  const old='  var stack:array<u32,32>;stack[0]=triangleInfo.nodeCount-1u;\ntriangleIBox(origin,direction,node.lo,node.hi,tMax)\ntriangleIBox(origin,direction,lo,hi,tMax)';
  assert.equal(restorePreparedQuery(prepareTriangleQuerySource(old)),old);
  assert.throws(()=>restorePreparedQuery(old),/seam/);
  const c=preparedBoxCases();assert.ok(c.length>8000);assert.equal(c[0].expected,0);assert.equal(c[1].expected,1);
});
