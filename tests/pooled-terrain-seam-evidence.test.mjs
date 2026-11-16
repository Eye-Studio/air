import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decodeTerrainMeshes,terrainMeshSHA256} from '../tools/terrain-mesh-capture.mjs';
import {analyzeTerrainMeshSeams} from '../tools/terrain-mesh-seams.mjs';

test('retained actual geometry round-trips and reproduces24 seam gaps without preparing terrain',()=>{
  const root=new URL('../docs/evidence/pooled-terrain-seams-20261116/',import.meta.url);
  const binary=readFileSync(new URL('terrain-meshes.bin',root));
  const manifestBytes=readFileSync(new URL('terrain-meshes.json',root));
  const receipt=JSON.parse(readFileSync(new URL('seams.json',root)));
  assert.equal(terrainMeshSHA256(binary),receipt.files.binarySHA256);
  assert.equal(terrainMeshSHA256(manifestBytes),receipt.files.manifestSHA256);
  const geometry=decodeTerrainMeshes(binary,JSON.parse(manifestBytes));
  const result=analyzeTerrainMeshSeams(geometry);
  assert.equal(geometry.tiles.length,16);assert.equal(binary.length,247872);
  assert.equal(result.analyzedNeighborPairs,24);assert.equal(result.analyzedInternalCorners,9);
  assert.equal(result.mismatchedNeighborPartitions,12);
  assert.deepEqual(result.maxSeparationMeters,receipt.maxSeparationMeters);
  assert.ok(result.maxSeparationMeters.min>.74&&result.maxSeparationMeters.max<.75);
  assert.equal(result.scalarSourceQueries,0);assert.equal(result.seamsAccepted,false);
});
