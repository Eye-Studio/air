import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {solvePackedReliefRadial as solve} from '../engine/world/packed-relief-radial-solve.mjs';
import {createPackedReliefTileSampler as sampler} from '../engine/world/packed-relief-tile-sampler.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';
import {validateConformingTerrainField as validate,fieldGeometryHash} from '../tools/conforming-terrain-field-validation.mjs';
import {repairConformingTerrainCentroids as repair,runConformingTerrainCentroidRepair as run}
  from '../tools/conforming-terrain-centroid-repair.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex');
const bytes=r=>new TextEncoder().encode(JSON.stringify(r));
function fixture(){
  const d=24,p=new Float32Array(145);p.set([3,1,4,2,0,400,2,100,100]);p.fill(100,16,24);p[15]=d;
  p[d]=1;p[d+2]=64;p[d+3]=1;p[d+36]=40000;
  p.set([0,0,100000,100000,1,0,0,9,0,1,0,9,0,0,1,1,4.25,4.25,100,-100,0,1,0,400,0,0,0,0,1,3855,0,0],28);p.fill(20,64);
  const frame={cameraPosition:[0,0,100020],bodyCenter:[0,0,0],bodyRadius:100000,cameraHeight:20};
  const view={cameraPosition:[0,0,100020],forward:[0,0,-1],right:[1,0,0],up:[0,1,0],width:512,height:320,
    fov:60,pixels:.25,minimumMeters:.05,maximumMeters:1};
  const provenance={packetSHA256:sha(new Uint8Array(p.buffer)),archiveSHA256:'a'.repeat(64),preparationFrameSHA256:'b'.repeat(64),preparationFrame:structuredClone(frame)};
  const tileFrame={anchor:[0,0,100020],axes:[[1,0,0],[0,0,1],[0,-1,0]]};
  const preparation={...structuredClone(provenance),sourceVersion:3,view:structuredClone(view),viewKey:createTerrainViewError(view).viewKey,
    budget:{maxSampleCalls:250000,maxTriangles:32768},perTileBudget:{tolerance:1e-4},totalSampleCalls:64317,
    gpuCertified:false,runtimeAdmitted:false,continuousAccepted:false,rows:Array.from({length:16},()=>({outputTriangles:1,tile:{frame:structuredClone(tileFrame)}}))};
  const conforming={mesh:{positions:Float64Array.from([-1,-1,1,1,-1,1,0,1,1]),normals:Float32Array.from([0,0,1,0,0,1,0,0,1]),
    uvs:new Float32Array(6).fill(.5),indices:Uint32Array.from([0,1,2])},frame:{anchor:[0,0,100020],axes:[[1,0,0],[0,1,0],[0,0,1]]},
    geographicCoordinates:new Float64Array(6),geometricIDs:Uint32Array.from([0,1,2]),ownerTileIndices:new Uint8Array(3),
    ownerVertexIndices:Uint32Array.from([0,1,2]),inputTileIndices:new Uint8Array(1),inputTriangleIndices:new Uint32Array(1),
    validationInvalidated:new Uint8Array(1).fill(1),historicalInputReceipts:[],metadata:{sourceErrorValidation:'invalidated-for-all-output-triangles',
      sourceQueries:0,runtimeAdmitted:false,gpuCertified:false,sourceAuthenticityProven:false,currentGenerationProven:false,
      continuousAccepted:false,firstRootAccepted:false,physicsAccepted:false,fpsAccepted:false}};
  const input={conforming,fixture:{packet:p,descriptor:{frame},view,provenance},preparation,
    inputHashes:{captureManifestSHA256:'c'.repeat(64),captureBinarySHA256:'d'.repeat(64)},
    tileFrames:Array.from({length:16},()=>structuredClone(tileFrame))};
  const failed=validate(input);assert.equal(failed.failedFaces,1);
  return {...input,failedReportBytes:bytes(failed)};
}

test('shared radial loop has no hidden anchor query and bounded source/failure behavior',()=>{
  const context={cameraPosition:[0,0,100020],bodyCenter:[0,0,0],bodyRadius:100000,cameraHeight:20};let calls=0;
  const result=solve({context,center:[0,0,0],latitude:0,longitude:0,sample:p=>{calls++;return {field:p[2]-100020};}});
  assert.equal(calls,2);assert.equal(result.sampleCalls,2);assert.deepEqual(result.position,[0,0,100020]);
  let failedCalls=0;assert.throws(()=>solve({context,center:[0,0,0],latitude:0,longitude:0,
    sample:()=>{failedCalls++;return {field:1};}}),/did not converge/);assert.equal(failedCalls,12);
  assert.throws(()=>solve({context,center:[0,0,0],latitude:0,longitude:0,sample:()=>{throw Error('source fatal');}}),/source fatal/);
});

test('sampler extraction retains the pre-extraction serialized arithmetic/statistics fingerprint',()=>{
  const s=sampler({surface:{referenceOnly:true,runtimeAdmitted:false,samplePosition:p=>({field:Math.hypot(...p)-100000-20})},
    frame:{cameraPosition:[0,0,100020],bodyCenter:[0,0,0],bodyRadius:100000,cameraHeight:20},latitude:[-.001,.001],longitude:[-.001,.001]});
  const data=[s.frame,s.sample(0,0),s.sample(.3,.7),s.residual([0,0,0]),s.statistics()];
  assert.equal(sha(JSON.stringify(data)),'7c93acfbc3d05a5c4a001c4333ea9dea96757eca19520446c76f82ed95617668');
});

test('one projected interior centroid creates exactly3 children and preserves all original positions/edges',()=>{
  const input=fixture(),before=structuredClone(input),r=repair(input),old=input.conforming;
  assert.deepEqual(input,before);assert.equal(r.repairReport.actualSolveQueries,2);assert.equal(r.repairReport.solves.length,1);
  assert.deepEqual(r.conforming.mesh.positions.subarray(0,9),old.mesh.positions);
  assert.deepEqual(Array.from(r.conforming.mesh.indices),[0,1,3,1,2,3,2,0,3]);
  assert.deepEqual(Array.from(r.conforming.parentFaceIndices),[0,0,0]);
  assert.deepEqual(Array.from(r.conforming.inputTriangleIndices),[0,0,0]);assert.ok(r.conforming.validationInvalidated.every(x=>x===1));
  assert.equal(r.conforming.ownerVertexIndices[3],0xffffffff);assert.equal(r.repairReport.oldFaces,1);assert.equal(r.repairReport.newFaces,3);
  assert.equal(r.repairReport.originalEdgesUnchanged,true);assert.ok(Math.abs(r.repairReport.solves[0].fieldAtSolvedWorldPosition)<=1e-4);
  const report=validate({...input,conforming:r.conforming,extraDebits:r.extraDebits});
  assert.equal(report.originalPreparationCalls,64317);assert.equal(report.extraSourceQueries,18);
  assert.equal(report.newSourceQueries,48);assert.equal(report.totalSourceCalls,64383);
  assert.equal(report.extraDebits.failedCensus.sourceQueries,16);assert.equal(report.extraDebits.centroidSolves.sourceQueries,2);
  assert.equal(report.allSamplesEvaluated,true);assert.equal(report.status,'finite-sample-failed');
  assert.equal(fieldGeometryHash(r.conforming),r.repairReport.newFieldGeometrySHA256);
});

test('failed census source/frame/view/geometry/counter pinning rejects before repair',()=>{
  const mutations=[r=>{r.originalPreparationCalls++;},r=>{r.totalSourceCalls++;},r=>{r.inputHashes.fieldGeometrySHA256='0'.repeat(64);},
    r=>{r.inputHashes.captureBinarySHA256='0'.repeat(64);},r=>{r.preparationFrame.cameraHeight++;},r=>{r.view.width++;},
    r=>{r.faces[0].trainingThresholdMeters=1;},r=>{r.failures.push(r.failures[0]);}];
  for(const mutate of mutations){const input=fixture(),report=JSON.parse(new TextDecoder().decode(input.failedReportBytes));mutate(report);
    input.failedReportBytes=bytes(report);assert.throws(()=>repair(input));}
  const frames=fixture();frames.tileFrames[0].axes[1]=[0,1,0];assert.throws(()=>repair(frames),/tile frame/);
});

test('complete attempt budget includes first failed census; no repeated repair or omitted debits',()=>{
  const input=fixture(),report=JSON.parse(new TextDecoder().decode(input.failedReportBytes));
  input.preparation.totalSampleCalls=249930;report.originalPreparationCalls=249930;report.totalSourceCalls=249946;
  input.failedReportBytes=bytes(report);assert.throws(()=>repair(input),/full one-shot/);
  const a=fixture(),r=repair(a);
  assert.throws(()=>repair({...a,conforming:r.conforming}),/repeated/);
  assert.throws(()=>validate({...a,conforming:r.conforming}),/requires explicit extra debit/);
  const bad=structuredClone(r.extraDebits);bad.failedCensus.sourceQueries=0;
  assert.throws(()=>validate({...a,conforming:r.conforming,extraDebits:bad}),/prior census/);
  const badSolves=structuredClone(r.extraDebits);badSolves.centroidSolves.sourceQueries=0;
  assert.throws(()=>validate({...a,conforming:r.conforming,extraDebits:badSolves}),/actual centroid/);
});

test('new arrays/history are owned; flags remain finite-only and positive normals are enforced',()=>{
  const input=fixture(),r=repair(input),saved=r.conforming.mesh.positions.slice();
  input.conforming.mesh.positions.fill(NaN);input.fixture.packet.fill(NaN);assert.deepEqual(r.conforming.mesh.positions,saved);
  assert.ok(Object.isFrozen(r.repairReport)&&Object.isFrozen(r.extraDebits)&&Object.isFrozen(r.conforming.metadata));
  for(const key of ['continuousAccepted','firstRootAccepted','physicsAccepted','gpuCertified','runtimeAdmitted','fpsAccepted',
    'sourceAuthenticityProven','currentGenerationProven','worldSelfIntersectionProven'])assert.equal(r.repairReport[key],false);
  for(let i=0;i<r.conforming.mesh.normals.length;i+=3)assert.ok(r.conforming.mesh.normals[i+2]>0);
});

test('runner preflight prevents any capture access on existingoutput; no preparation call exists',()=>{
  const root=mkdtempSync(join(tmpdir(),'centroid-repair-test-'));
  try{const path=join(root,'old.json');writeFileSync(path,'existing',{flag:'wx'});
    assert.throws(()=>run('missing-capture','missing-report',path),/new output/);assert.equal(readFileSync(path,'utf8'),'existing');
  }finally{rmSync(root,{recursive:true,force:true});}
  const source=readFileSync(new URL('../tools/conforming-terrain-centroid-repair.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/preparePooledTerrainProbe|preparePartitionedTerrain\(|prepareAdaptivePackedReliefTile\(|requestDevice/);
  assert.ok(source.indexOf('worstCaseTotal<=250000')<source.indexOf('const surface=createPackedReliefSurface'));
});
