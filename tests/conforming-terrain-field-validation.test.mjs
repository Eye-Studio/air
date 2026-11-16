import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {validateConformingTerrainField as validate,runConformingTerrainFieldValidation as run,
  CONFORMING_TRAINING_WEIGHTS as training,CONFORMING_HOLDOUT_WEIGHTS as holdouts}
  from '../tools/conforming-terrain-field-validation.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function input({heightOffset=0,faces=2}={}){
  const d=24,p=new Float32Array(145);p.set([3,1,4,2,0,400,2,100,100]);p.fill(100,16,24);p[15]=d;
  p[d]=1;p[d+2]=d+40;p[d+3]=1;
  p.set([0,0,100000,100000,1,0,0,9,0,1,0,9,0,0,1,1,
    4.25,4.25,100,-100,0,1,0,400,0,0,0,0,1,3855,0,0],d+4);p[d+36]=40000;p.fill(20,d+40);
  const frame={cameraPosition:[0,0,100020],bodyCenter:[0,0,0],bodyRadius:100000,cameraHeight:20};
  const view={cameraPosition:[0,0,100020],forward:[0,0,-1],right:[1,0,0],up:[0,1,0],width:512,height:320,
    fov:60,pixels:.25,minimumMeters:.05,maximumMeters:1};
  const provenance={packetSHA256:sha(new Uint8Array(p.buffer)),archiveSHA256:'a'.repeat(64),
    preparationFrameSHA256:'b'.repeat(64),preparationFrame:structuredClone(frame)};
  const preparation={...structuredClone(provenance),sourceVersion:3,view:structuredClone(view),viewKey:createTerrainViewError(view).viewKey,
    budget:{maxSampleCalls:250000,maxTriangles:32768},perTileBudget:{tolerance:1e-4},totalSampleCalls:64317,
    gpuCertified:false,runtimeAdmitted:false,continuousAccepted:false,rows:Array.from({length:16},()=>({outputTriangles:1}))};
  const conforming={mesh:{positions:Float64Array.from([-1,-1,heightOffset,1,-1,heightOffset,0,1,heightOffset]),
    indices:Uint32Array.from(Array.from({length:faces},()=>[0,1,2]).flat())},
    frame:{anchor:[0,0,100020],axes:[[1,0,0],[0,1,0],[0,0,1]]},
    metadata:{sourceErrorValidation:'invalidated-for-all-output-triangles',sourceQueries:0,runtimeAdmitted:false,gpuCertified:false},
    validationInvalidated:new Uint8Array(faces).fill(1),inputTileIndices:new Uint8Array(faces),inputTriangleIndices:new Uint32Array(faces),
    triangleErrorLimits:new Float64Array(faces).fill(999),historicalInputReceipts:[{validation:{aboveTarget:0}}]};
  return {conforming,fixture:{packet:p,descriptor:{frame},view,provenance},preparation,
    inputHashes:{captureManifestSHA256:'c'.repeat(64),captureBinarySHA256:'d'.repeat(64)}};
}

test('training stencil matches the original13 weights/order exactly plus3 offset holdouts',()=>{
  assert.equal(training.length,13);assert.equal(holdouts.length,3);
  const builder=readFileSync(new URL('../engine/world/packed-relief-tile-adaptive.mjs',import.meta.url),'utf8');
  const candidate=readFileSync(new URL('../tools/conforming-terrain-field-validation.mjs',import.meta.url),'utf8');
  const block=s=>s.slice(s.indexOf('const weights='),s.indexOf('for(const w of weights)')).replaceAll('\r\n','\n');
  assert.equal(block(candidate),block(builder));
  assert.deepEqual(holdouts,[[.2,.2,.6],[.2,.6,.2],[.6,.2,.2]]);
  for(const w of training){assert.equal(w.reduce((s,x)=>s+x,0),1);assert.ok(Math.max(...w)<1);assert.ok(Object.isFrozen(w));}
});

test('limits are recomputed and every sample is counted, not inherited from valid old receipts',()=>{
  const args=input(),report=validate(args);
  assert.equal(report.status,'finite-sample-passed-reference-only');assert.equal(report.triangles,2);
  assert.equal(report.newSourceQueries,32);assert.equal(report.totalSourceCalls,64349);
  assert.equal(report.trainingSamples,26);assert.equal(report.holdoutSamples,6);assert.equal(report.vertexSamples,0);
  assert.ok(report.faces.every(f=>f.limitMeters===.05&&f.trainingThresholdMeters===.05*.8));
  assert.equal(report.currentLimitsRecomputed,true);assert.equal(report.inheritedLimitsUsed,false);
  assert.equal(report.preparationRuns,0);assert.equal(report.sourceSolves,0);
  assert.equal(report.failures.length,0);assert.ok(report.maxAbsField>0);
  assert.match(report.inputHashes.fieldGeometrySHA256,/^[0-9a-f]{64}$/);
  assert.equal(report.viewKey,createTerrainViewError(args.fixture.view).viewKey);
});

test('all failures remain visible without early training exits or skipped holdouts',()=>{
  const report=validate(input({heightOffset:1,faces:3}));
  assert.equal(report.status,'finite-sample-failed');assert.equal(report.newSourceQueries,48);
  assert.equal(report.trainingFailures,39);assert.equal(report.holdoutFailures,9);assert.equal(report.failedFaces,3);
  assert.equal(report.failures.length,48);assert.equal(report.trainingFailedFaces,3);assert.equal(report.holdoutFailedFaces,3);
  for(let face=0;face<3;face++)assert.deepEqual(report.failures.filter(f=>f.face===face).map(f=>f.sample),Array.from({length:16},(_,i)=>i));
  assert.ok(report.faces.every(f=>f.trainingSamples===13&&f.holdoutSamples===3));
  assert.equal(report.allSamplesEvaluated,true);
});

test('packet/frame/view identity drift and missing invalidation are rejected',()=>{
  const changes=[a=>{a.preparation.packetSHA256='f'.repeat(64);},a=>{a.fixture.descriptor.frame.cameraHeight++;},
    a=>{a.preparation.preparationFrame.bodyRadius++;},a=>{a.fixture.view.width++;},a=>{a.preparation.viewKey='foreign';},
    a=>{a.preparation.archiveSHA256='f'.repeat(64);},a=>{a.conforming.validationInvalidated[0]=0;},
    a=>{a.conforming.inputTriangleIndices[0]=999;},a=>{a.conforming.mesh.positions[0]=NaN;}];
  for(const change of changes){const a=input();change(a);assert.throws(()=>validate(a));}
});

test('full-plan budget precedes source construction; source errors remain fatal',()=>{
  const a=input({faces:1});a.preparation.totalSampleCalls=249990;
  a.fixture.packet[64]=NaN;
  a.fixture.provenance.packetSHA256=a.preparation.packetSHA256=sha(new Uint8Array(a.fixture.packet.buffer));
  assert.throws(()=>validate(a),/full 16-sample plan/);
  const fatal=input();fatal.fixture.descriptor.frame.bodyRadius++;
  fatal.fixture.provenance.preparationFrame=structuredClone(fatal.fixture.descriptor.frame);
  fatal.preparation.preparationFrame=structuredClone(fatal.fixture.descriptor.frame);
  assert.throws(()=>validate(fatal),/radius mismatch/);
  const tooMany=input({faces:32769});assert.throws(()=>validate(tooMany),/bounded F64 mesh/);
});

test('reports own immutable data with finite-sample-only false qualification flags',()=>{
  const a=input({heightOffset:1}),r=validate(a),saved=structuredClone(r);
  a.fixture.packet.fill(NaN);a.fixture.view.width=1;a.fixture.descriptor.frame.cameraHeight=999;a.conforming.mesh.positions.fill(9);
  assert.deepEqual(r,saved);
  for(const value of [r,r.faces,...r.faces,r.failures,...r.failures,r.inputHashes,r.preparationFrame,r.view])assert.ok(Object.isFrozen(value));
  for(const k of ['sourceAuthenticityProven','currentGenerationProven','continuousAccepted','firstRootAccepted','physicsAccepted',
    'gpuCertified','runtimeAdmitted','fpsAccepted','ordinaryAccepted'])assert.equal(r[k],false);
});

test('CLI output preflight blocks work and source has no preparation/GPU entry point',()=>{
  const root=mkdtempSync(join(tmpdir(),'conforming-field-test-'));
  try{const output=join(root,'exists.json');writeFileSync(output,'existing',{flag:'wx'});
    assert.throws(()=>run(join(root,'not-a-capture'),output),/new output file/);assert.equal(readFileSync(output,'utf8'),'existing');
  }finally{rmSync(root,{recursive:true,force:true});}
  const source=readFileSync(new URL('../tools/conforming-terrain-field-validation.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/preparePooledTerrainProbe|preparePartitionedTerrain\(|prepareAdaptivePackedReliefTile\(|requestAdapter|requestDevice/);
  assert.ok(source.indexOf('plannedCalls<=250000-debit')<source.indexOf('const surface=createPackedReliefSurface'));
});
