import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeTerrainMeshSeams as analyze} from '../tools/terrain-mesh-seams.mjs';
import {terrainMeshFixture as fixture} from './helpers/terrain-mesh-fixture.mjs';

test('all24neighbors and9internalcorners receive outward bounds without a passing tolerance',()=>{
  const r=analyze(fixture());assert.equal(r.neighborPairs,24);assert.equal(r.analyzedNeighborPairs,24);
  assert.equal(r.internalCorners,9);assert.equal(r.analyzedInternalCorners,9);
  assert.equal(r.mismatchedNeighborPartitions,0);assert.equal(r.maxSeparationMeters.min,0);
  assert.ok(r.maxSeparationMeters.max<1e-12);assert.ok(r.maxSeparationMeters.max>0);
  assert.equal(r.scalarSourceQueries,0);assert.equal(r.seamsAccepted,false);assert.ok(Object.isFrozen(r.neighbors));
});

test('mismatched knot partition with midpoint bow is not hidden by equal endpoints',()=>{
  const r=analyze(fixture({bowIndex:1})),pair=r.neighbors.find(n=>n.a===0&&n.b===1);
  assert.equal(pair.matchingKnotPartition,false);assert.equal(pair.unionKnotCount,3);
  assert.equal(pair.knotMismatch.bOnlyCount,1);assert.ok(pair.maxSeparationMeters.min>.249999);
  assert.ok(pair.maxSeparationMeters.max<.250001);assert.ok(r.unmatchedKnotOccurrences>0);
  assert.ok(r.corners.every(c=>c.maxSeparationMeters.max<1e-12));
});

test('different tile axes/local coordinates reconstruct the same seam geometry',()=>{
  const x=fixture({rotatedIndex:1});assert.notDeepEqual(x.tiles[0].tile.mesh.positions,x.tiles[1].tile.mesh.positions);
  const r=analyze(x),pair=r.neighbors.find(n=>n.a===0&&n.b===1);
  assert.equal(pair.maxSeparationMeters.min,0);assert.ok(pair.maxSeparationMeters.max<1e-12);
});

test('boundary winding/incidence, unique parameters and geographic identity are strict',()=>{
  const wrong=fixture();wrong.tiles[0].tile.mesh.indices.set([0,1,2],0);assert.throws(()=>analyze(wrong),/winding/);
  const duplicate=fixture();duplicate.tiles[0].tile.parameterCoordinates.set([0,0],2);assert.throws(()=>analyze(duplicate),/duplicate/);
  const edge=fixture();edge.report.rows[1].longitude[0]+=.1;assert.throws(()=>analyze(edge),/longitude edge/);
});
