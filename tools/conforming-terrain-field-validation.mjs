import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadPartitionedTerrainFixture} from './partitioned-terrain-preparation-probe.mjs';
import {decodeTerrainMeshes,TERRAIN_CAPTURE_MAX_BYTES} from './terrain-mesh-capture.mjs';
import {conformTerrainBoundaries} from '../engine/world/conforming-terrain-boundary.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';

const weights=[[1/3,1/3,1/3]];
for(let a=0;a<=4;a++)for(let b=0;b<=4-a;b++){
  const c=4-a-b;if(Math.max(a,b,c)<4)weights.push([a/4,b/4,c/4]);
}
for(const w of weights)Object.freeze(w);Object.freeze(weights);
export const CONFORMING_TRAINING_WEIGHTS=weights;
export const CONFORMING_HOLDOUT_WEIGHTS=Object.freeze([[.2,.2,.6],[.2,.6,.2],[.6,.2,.2]].map(Object.freeze));
const allWeights=Object.freeze([...weights,...CONFORMING_HOLDOUT_WEIGHTS]);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const require=(ok,message)=>{if(!ok)throw RangeError('Conforming field validation: '+message);};
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const shared=v=>typeof SharedArrayBuffer!=='undefined'&&v?.buffer instanceof SharedArrayBuffer;
export function fieldGeometryHash(result){
  const hash=createHash('sha256').update(JSON.stringify(result.frame));
  for(const [array,size,set]of [[result.mesh.positions,8,'setFloat64'],[result.mesh.indices,4,'setUint32'],
    [result.inputTileIndices,1,'setUint8'],[result.inputTriangleIndices,4,'setUint32']]){
    const bytes=new Uint8Array(array.length*size),view=new DataView(bytes.buffer);
    array.forEach((x,i)=>view[set](i*size,x,true));hash.update(bytes);
  }
  return hash.digest('hex');
}

/** Finite CPU F64 source samples only. Tests can supply synthetic matching
 * authority objects; actual archive authentication belongs to the runner's
 * existing pinned fixture loader. Neither identity matching nor finite sample
 * passes establish current publication, continuous error, roots or GPU parity.
 */
export function validateConformingTerrainField({conforming:result,fixture,preparation,inputHashes,extraDebits=null}={}){
  require(result&&fixture&&preparation&&inputHashes,'explicit geometry, fixture and capture receipt');
  for(const key of ['captureManifestSHA256','captureBinarySHA256'])require(/^[0-9a-f]{64}$/.test(inputHashes[key]),'input hash '+key);
  const packet=fixture.packet;
  require(packet instanceof Float32Array&&!shared(packet)&&packet.byteLength<=64*1024*1024,'owned bounded source packet');
  const packetHash=sha(new Uint8Array(packet.buffer,packet.byteOffset,packet.byteLength));
  require(packetHash===fixture.provenance?.packetSHA256&&packetHash===preparation.packetSHA256,'source packet identity');
  for(const key of ['archiveSHA256','preparationFrameSHA256'])require(/^[0-9a-f]{64}$/.test(fixture.provenance[key])
    &&fixture.provenance[key]===preparation[key],'original fixture identity '+key);
  assert.deepEqual(fixture.descriptor?.frame,fixture.provenance.preparationFrame,'Fixture source frame changed');
  assert.deepEqual(preparation.preparationFrame,fixture.descriptor.frame,'Capture source frame changed');
  assert.deepEqual(preparation.view,fixture.view,'Capture view changed');
  require(fixture.view.pixels===.25&&fixture.view.minimumMeters===.05&&fixture.view.maximumMeters===1,'unchanged view-error policy');
  const policy=createTerrainViewError(fixture.view);
  require(preparation.viewKey===policy.viewKey&&preparation.sourceVersion===packet[0],'current source/view policy identity');
  const debit=preparation.totalSampleCalls;
  require(preparation.budget?.maxSampleCalls===250000&&preparation.budget.maxTriangles===32768
    &&Number.isSafeInteger(debit)&&debit>=0&&debit<=250000&&preparation.perTileBudget?.tolerance===1e-4,'original budget/tolerance ledger');
  require(preparation.gpuCertified===false&&preparation.runtimeAdmitted===false&&preparation.continuousAccepted===false,'reference-only preparation');
  let extraQueries=0;
  if(extraDebits!==null){
    const old=extraDebits.failedCensus,solves=extraDebits.centroidSolves;
    require(old&&solves&&Object.keys(extraDebits).length===2,'explicit failed-census and solve debits');
    for(const hash of [old.reportSHA256,old.fieldGeometrySHA256,solves.receiptSHA256])require(/^[0-9a-f]{64}$/.test(hash),'extra-debit receipt hash');
    require(Number.isSafeInteger(old.triangles)&&old.triangles>0&&old.triangles<=32768&&old.sourceQueries===old.triangles*16,
      'complete prior census debit');
    require(Number.isSafeInteger(solves.failedFaces)&&solves.failedFaces>0&&solves.failedFaces<=old.triangles
      &&Number.isSafeInteger(solves.sourceQueries)&&solves.sourceQueries>=solves.failedFaces&&solves.sourceQueries<=12*solves.failedFaces,
      'bounded actual centroid-solve debit');
    require(result.metadata?.repairAttempt===1&&result.metadata.failedCensusSHA256===old.reportSHA256
      &&result.metadata.failedFieldGeometrySHA256===old.fieldGeometrySHA256&&result.metadata.sourceQueries===solves.sourceQueries,
      'repair ledger matches geometry metadata');
    extraQueries=old.sourceQueries+solves.sourceQueries;
  }else require(result.metadata?.repairAttempt===undefined,'repair geometry requires explicit extra debit ledger');
  const {positions,indices}=result.mesh??{},count=indices?.length/3;
  require(positions instanceof Float64Array&&!shared(positions)&&positions.length%3===0&&positions.length<=3*131072
    &&indices instanceof Uint32Array&&!shared(indices)&&Number.isInteger(count)&&count>0&&count<=32768,'bounded F64 mesh/U32 faces');
  require(positions.every(Number.isFinite)&&indices.every(x=>x<positions.length/3),'finite geometry/index bounds');
  require(vector(result.frame?.anchor)&&Array.isArray(result.frame.axes)&&result.frame.axes.length===3&&result.frame.axes.every(vector),'explicit finite shared frame');
  require(result.metadata?.sourceErrorValidation==='invalidated-for-all-output-triangles'&&(extraDebits!==null||result.metadata.sourceQueries===0)
    &&result.metadata.runtimeAdmitted===false&&result.metadata.gpuCertified===false,'unvalidated conformity input');
  require(result.validationInvalidated instanceof Uint8Array&&!shared(result.validationInvalidated)
    &&result.validationInvalidated.length===count&&result.validationInvalidated.every(x=>x===1),'all face receipts invalidated');
  require(result.inputTileIndices instanceof Uint8Array&&!shared(result.inputTileIndices)&&result.inputTileIndices.length===count
    &&result.inputTriangleIndices instanceof Uint32Array&&!shared(result.inputTriangleIndices)&&result.inputTriangleIndices.length===count,'face lineage');
  for(let i=0;i<count;i++)require(result.inputTileIndices[i]<16
    &&result.inputTriangleIndices[i]<(preparation.rows?.[result.inputTileIndices[i]]?.outputTriangles??0),'input face lineage bounds');
  const plannedCalls=count*allWeights.length;
  if(extraDebits!==null)require(count===extraDebits.failedCensus.triangles+2*extraDebits.centroidSolves.failedFaces,'one-shot three-child topology debit');
  require(plannedCalls<=250000-debit-extraQueries,'full 16-sample plan exceeds remaining global call budget');
  // Source construction and all sampling occur only after full-plan admission.
  const surface=createPackedReliefSurface(packet),faces=[],failures=[];
  let calls=0,trainingFailures=0,holdoutFailures=0,trainingFailedFaces=0,holdoutFailedFaces=0,maxAbsField=0;
  for(let face=0;face<count;face++){
    const ids=Array.from(indices.subarray(face*3,face*3+3));
    const triangle=ids.map(id=>Array.from(positions.subarray(id*3,id*3+3)));
    const limit=policy({triangle,frame:result.frame});
    require(Number.isFinite(limit)&&limit>=.05&&limit<=1,'recomputed bounded face limit');
    const trainingThreshold=Math.max(1e-4,limit*.8);
    let trainingMax=0,holdoutMax=0,trainingBad=0,holdoutBad=0;
    for(let sample=0;sample<allWeights.length;sample++){
      const w=allWeights[sample];
      const local=[0,1,2].map(k=>w.reduce((sum,v,j)=>sum+v*triangle[j][k],0));
      const world=result.frame.anchor.map((x,k)=>x+result.frame.axes.reduce((sum,axis,j)=>sum+axis[k]*local[j],0));
      require(world.every(Number.isFinite),'finite sample reconstruction');
      require(calls<plannedCalls&&debit+extraQueries+calls<250000,'independent immediate source-call cap');calls++;
      // Any source exception/nonfinite value is fatal, never a missing sample.
      const field=surface.samplePosition(world,fixture.descriptor.frame).field;
      require(Number.isFinite(field),'finite sampled source field');
      const residual=Math.abs(field),training=sample<weights.length,threshold=training?trainingThreshold:limit;
      maxAbsField=Math.max(maxAbsField,residual);
      if(training)trainingMax=Math.max(trainingMax,residual);else holdoutMax=Math.max(holdoutMax,residual);
      if(residual>threshold){
        failures.push({face,sample,phase:training?'training':'holdout',field,residualMeters:residual,thresholdMeters:threshold});
        if(training){trainingBad++;trainingFailures++;}else{holdoutBad++;holdoutFailures++;}
      }
    }
    if(trainingBad)trainingFailedFaces++;if(holdoutBad)holdoutFailedFaces++;
    faces.push({face,inputTile:result.inputTileIndices[face],inputTriangle:result.inputTriangleIndices[face],
      limitMeters:limit,trainingThresholdMeters:trainingThreshold,trainingSamples:13,holdoutSamples:3,
      trainingMaxResidualMeters:trainingMax,holdoutMaxResidualMeters:holdoutMax,
      trainingFailures:trainingBad,holdoutFailures:holdoutBad});
  }
  require(calls===plannedCalls,'complete finite sample census');
  return freeze({status:failures.length?'finite-sample-failed':'finite-sample-passed-reference-only',
    inputHashes:{captureManifestSHA256:inputHashes.captureManifestSHA256,captureBinarySHA256:inputHashes.captureBinarySHA256,
      packetSHA256:packetHash,archiveSHA256:fixture.provenance.archiveSHA256,
      preparationFrameSHA256:fixture.provenance.preparationFrameSHA256,fieldGeometrySHA256:fieldGeometryHash(result)},
    fieldGeometryHashFormat:'frame-JSON then positions-F64LE/indices-U32LE/inputTile-U8/inputTriangle-U32LE',
    viewKey:policy.viewKey,sourceVersion:packet[0],preparationFrame:structuredClone(fixture.descriptor.frame),view:structuredClone(fixture.view),
    originalPreparationCalls:debit,newSourceQueries:calls,totalSourceCalls:debit+extraQueries+calls,maxSourceCalls:250000,
    ...(extraDebits!==null?{extraSourceQueries:extraQueries,extraDebits:structuredClone(extraDebits)}:{}),
    triangles:count,maxTriangles:32768,trainingSamples:count*13,holdoutSamples:count*3,
    trainingWeights:weights,holdoutWeights:CONFORMING_HOLDOUT_WEIGHTS,trainingFailures,holdoutFailures,
    trainingFailedFaces,holdoutFailedFaces,failedFaces:faces.filter(f=>f.trainingFailures||f.holdoutFailures).length,
    maxAbsField,faces,failures,allSamplesEvaluated:true,vertexSamples:0,sourceSolves:extraDebits?.centroidSolves.failedFaces??0,preparationRuns:0,
    currentLimitsRecomputed:true,inheritedLimitsUsed:false,sourceErrorValidation:'finite-stencils-only',
    sourceAuthenticityProven:false,currentGenerationProven:false,continuousAccepted:false,firstRootAccepted:false,
    physicsAccepted:false,gpuCertified:false,runtimeAdmitted:false,fpsAccepted:false,ordinaryAccepted:false,
    scope:'Full finite F64 training/holdout census on changed geometry; no continuous/root/GPU/runtime qualification'});
}

/** Capture decode + cheap geometry transform; NEVER prepares terrain again. */
export function runConformingTerrainFieldValidation(captureDirectory,outputPath){
  require(typeof captureDirectory==='string'&&captureDirectory.trim()&&typeof outputPath==='string'&&outputPath.trim(),'explicit capture directory and NEW output file');
  const output=resolve(outputPath);require(!existsSync(output)&&statSync(dirname(output)).isDirectory(),'new output file in existing directory');
  const root=resolve(captureDirectory),manifestPath=join(root,'terrain-meshes.json'),binaryPath=join(root,'terrain-meshes.bin');
  require(statSync(manifestPath).size<=4*1024*1024&&statSync(binaryPath).size<=TERRAIN_CAPTURE_MAX_BYTES,'bounded captured files');
  const manifestBytes=readFileSync(manifestPath),binary=readFileSync(binaryPath),manifest=JSON.parse(manifestBytes);
  require(manifest.binaryFile==='terrain-meshes.bin','fixed relative binary filename');
  const captured=decodeTerrainMeshes(binary,manifest),fixture=loadPartitionedTerrainFixture();
  const conforming=conformTerrainBoundaries({tiles:captured.tiles,extents:captured.report.rows.map(({index,latitude,longitude})=>({index,latitude,longitude}))});
  const report=validateConformingTerrainField({conforming,fixture,preparation:captured.report,
    inputHashes:{captureManifestSHA256:sha(manifestBytes),captureBinarySHA256:sha(binary)}});
  writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});return report;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const report=runConformingTerrainFieldValidation(process.argv[2],process.argv[3]);
  console.log(JSON.stringify({status:report.status,triangles:report.triangles,newSourceQueries:report.newSourceQueries,
    totalSourceCalls:report.totalSourceCalls,trainingFailedFaces:report.trainingFailedFaces,holdoutFailedFaces:report.holdoutFailedFaces}));
}
