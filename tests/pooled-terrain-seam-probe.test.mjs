import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {persistPooledTerrainSeams,preparePooledTerrainSeamProbe} from '../tools/pooled-terrain-seam-probe.mjs';
import {decodeTerrainMeshes,terrainMeshSHA256 as sha} from '../tools/terrain-mesh-capture.mjs';
import {terrainMeshFixture as fixture} from './helpers/terrain-mesh-fixture.mjs';

test('single synthetic preparation persists owned geometry, readback manifest, then report',()=>{
  const root=mkdtempSync(join(tmpdir(),'terrain-seam-test-'));
  try{
    const target=join(root,'new'),input=fixture({bowIndex:1});let calls=0;
    const {report}=preparePooledTerrainSeamProbe(target,{prepare:()=>{calls++;return input;}});assert.equal(calls,1);
    assert.deepEqual(readdirSync(target).sort(),['seams.json','terrain-meshes.bin','terrain-meshes.json']);
    const binary=readFileSync(join(target,'terrain-meshes.bin')),manifestBytes=readFileSync(join(target,'terrain-meshes.json'));
    const manifest=JSON.parse(manifestBytes),decoded=decodeTerrainMeshes(binary,manifest);
    assert.deepEqual(decoded.report,input.report);assert.equal(report.readbackVerified,true);assert.equal(report.scalarSourceQueries,0);
    assert.equal(report.capturePublished,true);assert.equal(report.seamAnalysisCompleted,true);
    assert.equal(report.files.binarySHA256,sha(binary));assert.equal(report.files.manifestSHA256,sha(manifestBytes));
    assert.equal(manifest.binaryFile,'terrain-meshes.bin');assert.ok(!JSON.stringify(report).includes(root));
    assert.equal(JSON.parse(readFileSync(join(target,'seams.json'))).seamsAccepted,false);
    input.tiles[0].tile.mesh.positions.fill(NaN);assert.ok(decoded.tiles[0].tile.mesh.positions.every(Number.isFinite));
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('existing or invalid output parent prevents ANY preparation',()=>{
  const root=mkdtempSync(join(tmpdir(),'terrain-seam-test-'));let calls=0;
  try{
    const prepare=()=>{calls++;return fixture();};
    assert.throws(()=>preparePooledTerrainSeamProbe(root,{prepare}),/already exist/);
    assert.throws(()=>preparePooledTerrainSeamProbe(join(root,'absent','child'),{prepare}));
    assert.equal(calls,0);assert.deepEqual(readdirSync(root),[]);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('valid capture survives fatal seam validation, without a successful seam publication',()=>{
  const root=mkdtempSync(join(tmpdir(),'terrain-seam-test-'));
  try{
    const target=join(root,'failed'),input=fixture();input.tiles[0].tile.mesh.indices.set([0,1,2],0);
    assert.throws(()=>persistPooledTerrainSeams(input,target),/winding/);
    const manifest=JSON.parse(readFileSync(join(target,'terrain-meshes.json')));
    assert.equal(decodeTerrainMeshes(readFileSync(join(target,'terrain-meshes.bin')),manifest).tiles.length,16);
    const report=JSON.parse(readFileSync(join(target,'seams.json')));
    assert.equal(report.status,'seam-validation-failed');assert.equal(report.seamsAccepted,false);
    assert.equal(report.capturePublished,true);assert.equal(report.seamAnalysisCompleted,false);
    assert.equal(report.readbackVerified,true);
  }finally{rmSync(root,{recursive:true,force:true});}
});
