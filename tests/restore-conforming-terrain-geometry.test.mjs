import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';
import {applyConformingCentroidGeometry} from '../engine/world/conforming-terrain-centroid-geometry.mjs';
import {repairConformingTerrainCentroids} from '../tools/conforming-terrain-centroid-repair.mjs';
import {validateConformingTerrainField,fieldGeometryHash} from '../tools/conforming-terrain-field-validation.mjs';
import {restoreConformingCentroidGeometry as restore,restoreConformingTerrainGeometry,
  conformingTerrainStreamsSHA256 as fullHash} from '../tools/restore-conforming-terrain-geometry.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex'),bytes=v=>new TextEncoder().encode(JSON.stringify(v));
function syntheticReceipt(){
  const p=new Float32Array(145),d=24;p.set([3,1,4,2,0,400,2,100,100]);p.fill(100,16,24);p[15]=d;
  p[d]=1;p[d+2]=64;p[d+3]=1;p[d+36]=40000;
  p.set([0,0,100000,100000,1,0,0,9,0,1,0,9,0,0,1,1,4.25,4.25,100,-100,0,1,0,400,0,0,0,0,1,3855,0,0],28);p.fill(20,64);
  const frame={cameraPosition:[0,0,100120],bodyCenter:[0,0,0],bodyRadius:100000,cameraHeight:120};
  const view={cameraPosition:frame.cameraPosition.slice(),forward:[0,0,-1],right:[1,0,0],up:[0,1,0],width:512,height:320,
    fov:60,pixels:.25,minimumMeters:.05,maximumMeters:1};
  const provenance={packetSHA256:sha(new Uint8Array(p.buffer)),archiveSHA256:'a'.repeat(64),preparationFrameSHA256:'b'.repeat(64),preparationFrame:structuredClone(frame)};
  const tileFrame={anchor:[0,0,100020],axes:[[1,0,0],[0,0,1],[0,-1,0]]};
  const preparation={...structuredClone(provenance),sourceVersion:3,view:structuredClone(view),viewKey:createTerrainViewError(view).viewKey,
    budget:{maxSampleCalls:250000,maxTriangles:32768},perTileBudget:{tolerance:1e-4},totalSampleCalls:64317,
    gpuCertified:false,runtimeAdmitted:false,continuousAccepted:false,rows:Array.from({length:16},()=>({outputTriangles:1,tile:{frame:structuredClone(tileFrame)}}))};
  // Equilateral spherical vertices: the planar interior fails .04m training;
  // its three-child radial-centroid fan passes, with external edges unchanged.
  const z=Math.sqrt(100020**2-10000)-100020,x=Math.sqrt(3)*50;
  const base={mesh:{positions:Float64Array.from([0,100,z,-x,-50,z,x,-50,z]),normals:Float32Array.from([0,0,1,0,0,1,0,0,1]),
    uvs:new Float32Array(6).fill(.5),indices:Uint32Array.from([0,1,2])},frame:{anchor:[0,0,100020],axes:[[1,0,0],[0,1,0],[0,0,1]]},
    geographicCoordinates:new Float64Array(6),geometricIDs:Uint32Array.from([0,1,2]),ownerTileIndices:new Uint8Array(3),
    ownerVertexIndices:Uint32Array.from([0,1,2]),inputTileIndices:new Uint8Array(1),inputTriangleIndices:new Uint32Array(1),
    validationInvalidated:new Uint8Array(1).fill(1),historicalInputReceipts:[],metadata:{sourceErrorValidation:'invalidated-for-all-output-triangles',
      sourceQueries:0,runtimeAdmitted:false,gpuCertified:false,sourceAuthenticityProven:false,currentGenerationProven:false,
      continuousAccepted:false,firstRootAccepted:false,physicsAccepted:false,fpsAccepted:false}};
  const args={conforming:base,fixture:{packet:p,descriptor:{frame},view,provenance},preparation,
    inputHashes:{captureManifestSHA256:'c'.repeat(64),captureBinarySHA256:'d'.repeat(64)},tileFrames:Array.from({length:16},()=>structuredClone(tileFrame))};
  const failed=validateConformingTerrainField(args);assert.equal(failed.status,'finite-sample-failed');
  const repaired=repairConformingTerrainCentroids({...args,failedReportBytes:bytes(failed)});
  const validation=validateConformingTerrainField({...args,conforming:repaired.conforming,extraDebits:repaired.extraDebits});
  assert.equal(validation.status,'finite-sample-passed-reference-only');
  const receipt={status:validation.status,repair:repaired.repairReport,failedCensus:failed,validation,
    parentFaceIndices:Array.from(repaired.conforming.parentFaceIndices)};
  return {restoreArgs:{base,preparation,tileFrames:args.tileFrames,inputHashes:args.inputHashes,receiptBytes:bytes(receipt)},repaired,receipt};
}

test('synthetic source solve vs zero-query restore is byte-identical across ALL streams',()=>{
  const {restoreArgs,repaired}=syntheticReceipt(),before=structuredClone(restoreArgs),r=restore(restoreArgs);
  assert.deepEqual(restoreArgs,before);assert.equal(fieldGeometryHash(r.conforming),repaired.repairReport.newFieldGeometrySHA256);
  assert.equal(fullHash(r.conforming),fullHash(repaired.conforming));assert.equal(r.report.fullStreamSHA256,fullHash(repaired.conforming));
  assert.deepEqual(r.conforming,repaired.conforming);
  for(const key of ['positions','normals','uvs','indices']){
    const a=r.conforming.mesh[key],b=repaired.conforming.mesh[key];
    assert.deepEqual(new Uint8Array(a.buffer),new Uint8Array(b.buffer));assert.notEqual(a.buffer,b.buffer);
  }
  assert.equal(r.report.restorationSourceQueries,0);assert.equal(r.report.restorationSolves,0);
  assert.equal(r.report.restorationPreparationRuns,0);assert.equal(r.report.restorationCensusRuns,0);
  assert.equal(r.report.historicalLedger.centroidSolveQueries,2);assert.equal(r.conforming.metadata.sourceQueries,2);
  assert.equal(r.report.currentGenerationProven,false);assert.equal(r.report.gpuCertified,false);
});

test('full-stream hash catches normal/UV/geography/ID/lineage changes excluded from field hash',()=>{
  const {restoreArgs}=syntheticReceipt(),r=restore(restoreArgs),a=r.conforming;
  for(const key of ['normals','uvs']){
    const copy={...a,mesh:{...a.mesh,[key]:a.mesh[key].slice()}};copy.mesh[key][0]+=.01;
    assert.equal(fieldGeometryHash(copy),fieldGeometryHash(a));assert.notEqual(fullHash(copy),fullHash(a));
  }
  for(const key of ['geographicCoordinates','ownerVertexIndices','parentFaceIndices','validationInvalidated']){
    const copy={...a,[key]:a[key].slice()};copy[key][0]+=1;
    assert.notEqual(fullHash(copy),fullHash(a));
  }
  const wrongType={...a,mesh:{...a.mesh,normals:Float64Array.from(a.mesh.normals)}};
  assert.throws(()=>fullHash(wrongType),/exact finite unshared/);
  const nonfinite={...a,mesh:{...a.mesh,normals:a.mesh.normals.slice()}};nonfinite.mesh.normals[0]=NaN;
  assert.throws(()=>fullHash(nonfinite),/exact finite unshared/);
  if(typeof SharedArrayBuffer!=='undefined'){
    const normals=new Float32Array(new SharedArrayBuffer(a.mesh.normals.byteLength));normals.set(a.mesh.normals);
    assert.throws(()=>fullHash({...a,mesh:{...a.mesh,normals}}),/exact finite unshared/);
  }
});

test('receipt/capture/source/frame/view/ledger/all-pass drift fails closed',()=>{
  const {restoreArgs,receipt}=syntheticReceipt();
  for(const mutate of [r=>{r.validation.inputHashes.captureBinarySHA256='0'.repeat(64);},
    r=>{r.validation.inputHashes.packetSHA256='0'.repeat(64);},r=>{r.validation.preparationFrame.bodyRadius++;},
    r=>{r.failedCensus.view.width++;},r=>{r.validation.totalSourceCalls++;},r=>{r.validation.trainingFailures=1;},
    r=>{r.validation.faces[0].trainingMaxResidualMeters=999;},r=>{r.parentFaceIndices[0]=999;},
    r=>{r.repair.solves[0].storedLocalPosition[0]+=.001;}]){
    const changed=structuredClone(receipt);mutate(changed);assert.throws(()=>restore({...restoreArgs,receiptBytes:bytes(changed)}));
  }
  const changedBase=structuredClone(restoreArgs.base);changedBase.mesh.positions[0]+=.01;
  assert.throws(()=>restore({...restoreArgs,base:changedBase}),/base generation\/hash/);
});

test('both new hashes are required independently of the repair-receipt checksum',()=>{
  const {restoreArgs,receipt}=syntheticReceipt();
  const a=structuredClone(receipt);a.validation.inputHashes.fieldGeometrySHA256='0'.repeat(64);
  assert.throws(()=>restore({...restoreArgs,receiptBytes:bytes(a)}),/BOTH/);
  const b=structuredClone(receipt);b.repair.newFieldGeometrySHA256='0'.repeat(64);
  b.validation.extraDebits.centroidSolves.receiptSHA256=sha(JSON.stringify(b.repair));
  assert.throws(()=>restore({...restoreArgs,receiptBytes:bytes(b)}),/BOTH/);
});

test('pure kernel uses stored LOCAL positions, owns outputs and has no source/solver dependencies',()=>{
  const {restoreArgs,receipt}=syntheticReceipt(),s=structuredClone(receipt.repair.solves);
  s[0].solvedWorldPosition=[999,999,999];
  const result=applyConformingCentroidGeometry({conforming:restoreArgs.base,solves:s,tileFrames:restoreArgs.tileFrames,
    solveQueries:2,failedCensusSHA256:receipt.repair.failedCensusSHA256,oldFieldGeometrySHA256:receipt.repair.oldFieldGeometrySHA256});
  assert.deepEqual(Array.from(result.mesh.positions.slice(-3)),s[0].storedLocalPosition);
  const saved=result.mesh.positions.slice();restoreArgs.base.mesh.positions.fill(NaN);s[0].storedLocalPosition.fill(NaN);
  assert.deepEqual(result.mesh.positions,saved);assert.ok(Object.isFrozen(result.metadata));
  const source=readFileSync(new URL('../engine/world/conforming-terrain-centroid-geometry.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/\bimport\b|samplePosition|solvePacked|createPackedReliefSurface/);
  const loader=readFileSync(new URL('../tools/restore-conforming-terrain-geometry.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(loader,/validateConformingTerrainField\(|solvePackedReliefRadial|loadPartitionedTerrainFixture\(|preparePooledTerrainProbe/);
  assert.equal(typeof restoreConformingTerrainGeometry,'function');
});
