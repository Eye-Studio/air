import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {conformTerrainBoundaries as conform} from '../engine/world/conforming-terrain-boundary.mjs';
import {terrainMeshFixture} from './helpers/terrain-mesh-fixture.mjs';

function input(options){const f=terrainMeshFixture(options);return {tiles:f.tiles,
  extents:f.report.rows.map(({index,latitude,longitude})=>({index,latitude,longitude}))};}
function edgeIncidence(result){
  const counts=new Map(),ids=result.mesh.indices;
  for(let i=0;i<ids.length;i+=3)for(let j=0;j<3;j++){
    const a=ids[i+j],b=ids[i+(j+1)%3],key=Math.min(a,b)+':'+Math.max(a,b);counts.set(key,(counts.get(key)??0)+1);
  }
  assert.ok([...counts.values()].every(n=>n===1||n===2));return counts;
}

test('uniform tiles share corner/edge geometric IDs with deterministic captured owners',()=>{
  const a=input(),r=conform(a);assert.equal(r.metadata.outputVertices,25);assert.equal(r.metadata.outputTriangles,32);
  assert.equal(r.metadata.mergedSourceVertices,39);assert.equal(r.metadata.addedGeometricVertices,0);
  assert.equal(r.metadata.neighborPairs,24);assert.equal(r.metadata.internalFourTileCorners,9);
  const center=Array.from(r.geometricIDs).find(id=>r.mesh.positions[id*3]===1&&r.mesh.positions[id*3+2]===1);
  assert.equal(r.ownerTileIndices[center],0);assert.equal(r.ownerVertexIndices[center],3);
  assert.equal(r.metadata.sourceQueries,0);assert.ok(r.validationInvalidated.every(x=>x===1));
  assert.equal([...edgeIncidence(r).values()].filter(x=>x===1).length,16);
  for(let i=0;i<r.mesh.normals.length;i+=3)assert.deepEqual(Array.from(r.mesh.normals.subarray(i,i+3)),[0,1,0]);
  for(let i=0;i<r.inputTileIndices.length;i++){
    assert.ok(r.inputTileIndices[i]<16);assert.ok(r.inputTriangleIndices[i]<2);
  }
});

test('union knots preserve a captured bowed vertex and remove shared-edge T junctions',()=>{
  const r=conform(input({bowIndex:1}));assert.ok(r.metadata.addedBoundaryReferences>0);
  assert.ok(r.metadata.splitInputTriangles>0);assert.ok(r.metadata.addedGeometricVertices>0);edgeIncidence(r);
  const id=Array.from(r.geometricIDs).find(id=>r.mesh.positions[id*3]===1&&r.mesh.positions[id*3+2]===.5);
  assert.notEqual(id,undefined);assert.equal(r.mesh.positions[id*3+1],.25);
  assert.equal(r.ownerTileIndices[id],1);assert.equal(r.ownerVertexIndices[id],3);
  const incident=new Set();for(let i=0;i<r.mesh.indices.length;i++)if(r.mesh.indices[i]===id)incident.add(r.inputTileIndices[Math.floor(i/3)]);
  assert.ok(incident.has(0)&&incident.has(1));
  assert.ok(r.metadata.addedTriangles>0);assert.equal(r.metadata.invalidatedOutputTriangles,r.mesh.indices.length/3);
});

test('two boundary sides with collinear added knots fan around one strict interior centroid',()=>{
  const a=input({refinedIndex:1}),other=input({refinedIndex:4});a.tiles[4]=other.tiles[4];
  const r=conform(a),faces=Array.from(r.inputTileIndices).map((tile,i)=>({tile,triangle:r.inputTriangleIndices[i],i}))
    .filter(f=>f.tile===5&&f.triangle===0);
  assert.equal(faces.length,5);
  const ids=faces.map(f=>Array.from(r.mesh.indices.subarray(f.i*3,f.i*3+3)));
  const center=ids[0][0];assert.ok(ids.every(face=>face[0]===center));assert.equal(r.ownerVertexIndices[center],0xffffffff);
  const geo=r.geographicCoordinates.subarray(center*2,center*2+2);assert.ok(geo[0]>1&&geo[0]<2&&geo[1]>2&&geo[1]<3);
  edgeIncidence(r);
});

test('rotated local frames use shared reconstructed positions, not local coordinate equality',()=>{
  const r=conform(input({rotatedIndex:1})),plain=conform(input());
  assert.deepEqual(r.mesh.positions,plain.mesh.positions);assert.deepEqual(r.mesh.indices,plain.mesh.indices);
  assert.equal(r.metadata.displacedSourceVertices,0);assert.deepEqual(r.frame.axes,[[1,0,0],[0,1,0],[0,0,1]]);
});

test('changed captured duplicate uses lowest owner and invalidates every prior source receipt',()=>{
  const a=input();a.tiles[5].tile.mesh.positions[1]=.1;
  const r=conform(a);assert.ok(r.metadata.displacedSourceVertices>0);assert.ok(r.metadata.maxObservedDisplacementMeters>=.1);
  assert.equal(r.metadata.invalidatedInputTriangles,32);assert.equal(r.historicalInputReceipts.length,16);
  assert.equal(r.historicalInputReceipts[5].validation.aboveTarget,0);
  assert.equal(r.metadata.sourceErrorValidation,'invalidated-for-all-output-triangles');
  assert.ok(!Object.hasOwn(r,'triangleErrorLimits'));assert.ok(!Object.hasOwn(r,'validation'));
  for(const k of ['worldSelfIntersectionProven','seamsAccepted','coverageAccepted','continuousAccepted','firstRootAccepted',
    'physicsAccepted','gpuCertified','runtimeAdmitted','fpsAccepted','interiorErrorCertified','sourceAuthenticityProven','currentGenerationProven'])assert.equal(r.metadata[k],false);
});

test('fixed budgets, malformed geometry, domain identity and winding fail closed',()=>{
  const tooMany=input();tooMany.tiles[0].tile.mesh.indices=new Uint32Array(32769*3);assert.throws(()=>conform(tooMany),/cap/);
  const orphan=input();orphan.tiles[0].tile.mesh.positions=new Float64Array(30);assert.throws(()=>conform(orphan),/referenced input counts/);
  const bad=input();bad.tiles[0].tile.mesh.indices.set([0,1,2],0);assert.throws(()=>conform(bad),/parameter/);
  const domain=input();domain.extents[1].longitude[0]+=.1;assert.throws(()=>conform(domain),/shared longitude/);
  const collapsed=input();collapsed.tiles[0].tile.mesh.positions.fill(0);assert.throws(()=>conform(collapsed),/world face|inversion/);
  assert.throws(()=>conform({...input(),maxTriangles:100000}),/fixed caps/);
  const r=conform(input({refinedIndex:1}));assert.ok(r.metadata.outputTriangles<=32768);
  assert.ok(r.metadata.plannedBytesIncludingScratch<=64*1024*1024);
  const source=readFileSync(new URL('../engine/world/conforming-terrain-boundary.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/from ['"].*(?:node:|tools\/)|samplePosition|prepareAdaptive|requestDevice/);
  assert.ok(source.indexOf("'output/scratch geometry byte cap before allocation'")<source.indexOf('const positions=new Float64Array'));
});

test('output owns arrays and immutable lineage/history metadata without mutating inputs',()=>{
  const a=input({bowIndex:1}),before=structuredClone(a),r=conform(a),positions=r.mesh.positions.slice();assert.deepEqual(a,before);
  assert.notEqual(r.mesh.positions.buffer,a.tiles[0].tile.mesh.positions.buffer);
  a.tiles[0].tile.mesh.positions.fill(NaN);a.tiles[0].validation.aboveTarget=999;a.extents[0].longitude[0]=99;
  assert.deepEqual(r.mesh.positions,positions);assert.equal(r.historicalInputReceipts[0].validation.aboveTarget,0);
  for(const obj of [r,r.mesh,r.metadata,r.frame,r.frame.anchor,r.frame.axes,...r.frame.axes,r.historicalInputReceipts,
    ...r.historicalInputReceipts,r.historicalInputReceipts[0].validation])assert.ok(Object.isFrozen(obj));
  assert.equal(r.inputTileIndices.length,r.mesh.indices.length/3);assert.equal(r.inputTriangleIndices.length,r.inputTileIndices.length);
  const reversed=input({bowIndex:1});reversed.tiles.reverse();reversed.extents.reverse();
  const deterministic=conform(reversed);assert.deepEqual(deterministic.mesh,r.mesh);
  assert.deepEqual(deterministic.ownerVertexIndices,r.ownerVertexIndices);
});
