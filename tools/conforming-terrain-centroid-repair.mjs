import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {solvePackedReliefRadial} from '../engine/world/packed-relief-radial-solve.mjs';
import {applyConformingCentroidGeometry} from '../engine/world/conforming-terrain-centroid-geometry.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';
import {conformTerrainBoundaries} from '../engine/world/conforming-terrain-boundary.mjs';
import {loadPartitionedTerrainFixture} from './partitioned-terrain-preparation-probe.mjs';
import {decodeTerrainMeshes} from './terrain-mesh-capture.mjs';
import {fieldGeometryHash,validateConformingTerrainField,CONFORMING_TRAINING_WEIGHTS,CONFORMING_HOLDOUT_WEIGHTS}
  from './conforming-terrain-field-validation.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const require=(ok,message)=>{if(!ok)throw RangeError('Centroid repair: '+message);};
const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const shared=v=>typeof SharedArrayBuffer!=='undefined'&&v?.buffer instanceof SharedArrayBuffer;
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};

/** One attempt only. Parses an owned failed census, not caller failure flags.
 * Tests may use synthetic authority bytes. Real archive authentication uses
 * the existing pinned fixture loader in runConformingTerrainCentroidRepair.
 */
export function repairConformingTerrainCentroids({conforming:old,fixture,preparation,failedReportBytes,inputHashes,tileFrames}={}){
  require(failedReportBytes instanceof Uint8Array&&!shared(failedReportBytes)&&failedReportBytes.byteLength<=64*1024*1024,'bounded failed census bytes');
  const failedSHA=sha(failedReportBytes),failed=JSON.parse(new TextDecoder().decode(failedReportBytes));
  const n=old?.mesh?.positions?.length/3,t=old?.mesh?.indices?.length/3;
  require(Number.isInteger(n)&&n>=3&&n<=131072&&Number.isInteger(t)&&t>0&&t<=32768,'bounded old geometry');
  require(old.metadata?.repairAttempt===undefined&&failed.extraDebits===undefined,'no recursive/repeated repair');
  require(old.metadata?.sourceErrorValidation==='invalidated-for-all-output-triangles'&&old.metadata.sourceQueries===0,'unmodified conformity generation');
  const attributes=[[old.mesh.positions,Float64Array,n*3],[old.mesh.normals,Float32Array,n*3],[old.mesh.uvs,Float32Array,n*2],
    [old.mesh.indices,Uint32Array,t*3],[old.geographicCoordinates,Float64Array,n*2],[old.geometricIDs,Uint32Array,n],
    [old.ownerTileIndices,Uint8Array,n],[old.ownerVertexIndices,Uint32Array,n],[old.inputTileIndices,Uint8Array,t],
    [old.inputTriangleIndices,Uint32Array,t],[old.validationInvalidated,Uint8Array,t]];
  require(attributes.reduce((s,[a])=>s+(a?.byteLength??0),0)<=64*1024*1024,'old typed geometry cap');
  for(const [a,type,length]of attributes)require(a instanceof type&&!shared(a)&&a.length===length&&a.every(Number.isFinite),'owned typed old geometry');
  require(old.mesh.indices.every(i=>i<n)&&old.geometricIDs.every((id,i)=>id===i)&&old.validationInvalidated.every(x=>x===1),'old IDs/invalidation');
  require(vector(old.frame?.anchor)&&JSON.stringify(old.frame.axes)==='[[1,0,0],[0,1,0],[0,0,1]]','canonical shared world frame');
  const oldHash=fieldGeometryHash(old);
  require(failed.inputHashes?.fieldGeometrySHA256===oldHash,'failed census geometry hash');
  for(const key of ['captureManifestSHA256','captureBinarySHA256'])require(/^[0-9a-f]{64}$/.test(inputHashes?.[key])
    &&failed.inputHashes[key]===inputHashes[key],'saved capture identity '+key);
  const packet=fixture?.packet;
  require(packet instanceof Float32Array&&!shared(packet)&&packet.byteLength<=64*1024*1024,'owned original source packet');
  const packetHash=sha(new Uint8Array(packet.buffer,packet.byteOffset,packet.byteLength));
  require(packetHash===fixture.provenance?.packetSHA256&&packetHash===preparation.packetSHA256&&packetHash===failed.inputHashes.packetSHA256,'original packet identity');
  for(const key of ['archiveSHA256','preparationFrameSHA256'])require(/^[0-9a-f]{64}$/.test(fixture.provenance[key])
    &&fixture.provenance[key]===preparation[key]&&fixture.provenance[key]===failed.inputHashes[key],'original source identity '+key);
  assert.deepEqual(fixture.descriptor?.frame,fixture.provenance.preparationFrame,'Fixture frame changed');
  assert.deepEqual(failed.preparationFrame,fixture.descriptor.frame,'Failed census frame changed');
  assert.deepEqual(preparation.preparationFrame,fixture.descriptor.frame,'Capture frame changed');
  assert.deepEqual(failed.view,fixture.view,'Failed census view changed');assert.deepEqual(preparation.view,fixture.view,'Capture view changed');
  require(fixture.view.pixels===.25&&fixture.view.minimumMeters===.05&&fixture.view.maximumMeters===1,'unchanged view policy');
  const policy=createTerrainViewError(fixture.view);
  require(failed.viewKey===policy.viewKey&&preparation.viewKey===policy.viewKey&&failed.sourceVersion===packet[0]
    &&preparation.sourceVersion===packet[0],'original policy/source version');
  const debit=preparation.totalSampleCalls;
  require(Number.isSafeInteger(debit)&&debit>=0&&preparation.budget?.maxSampleCalls===250000
    &&preparation.budget.maxTriangles===32768&&preparation.perTileBudget?.tolerance===1e-4,'original preparation ledger');
  require(failed.originalPreparationCalls===debit&&failed.newSourceQueries===16*t&&failed.totalSourceCalls===debit+16*t
    &&failed.triangles===t&&failed.allSamplesEvaluated===true&&failed.trainingSamples===13*t&&failed.holdoutSamples===3*t
    &&failed.sourceSolves===0&&failed.preparationRuns===0&&failed.status==='finite-sample-failed','complete first failed census debit');
  assert.deepEqual(failed.trainingWeights,CONFORMING_TRAINING_WEIGHTS);assert.deepEqual(failed.holdoutWeights,CONFORMING_HOLDOUT_WEIGHTS);
  require(Array.isArray(tileFrames)&&tileFrames.length===16,'original captured tile frames');
  tileFrames.forEach((frame,i)=>{assert.deepEqual(frame,preparation.rows?.[i]?.tile?.frame,'Original tile frame changed');
    require(vector(frame?.axes?.[1]),'original tile-up');});
  require(Array.isArray(failed.faces)&&failed.faces.length===t&&Array.isArray(failed.failures)&&failed.failures.length<=16*t,'complete failed-face ledger');
  const perFace=Array.from({length:t},()=>({training:0,holdout:0})),uniqueSamples=new Set(),selected=new Set();
  failed.faces.forEach((face,i)=>{
    require(face.face===i&&face.inputTile===old.inputTileIndices[i]&&face.inputTriangle===old.inputTriangleIndices[i],'old face lineage');
    require(face.inputTile<16&&face.inputTriangle<(preparation.rows[face.inputTile]?.outputTriangles??0),'captured parent lineage');
    const ids=old.mesh.indices.subarray(i*3,i*3+3),triangle=Array.from(ids,id=>Array.from(old.mesh.positions.subarray(id*3,id*3+3)));
    const limit=policy({triangle,frame:old.frame});
    require(face.limitMeters===limit&&face.trainingThresholdMeters===Math.max(1e-4,limit*.8)
      &&face.trainingSamples===13&&face.holdoutSamples===3,'old census recomputed thresholds');
  });
  for(const failure of failed.failures){
    require(Number.isInteger(failure.face)&&failure.face>=0&&failure.face<t&&Number.isInteger(failure.sample)
      &&failure.sample>=0&&failure.sample<16,'failed sample index');
    const key=failure.face+':'+failure.sample;require(!uniqueSamples.has(key),'unique failed sample');uniqueSamples.add(key);
    const phase=failure.sample<13?'training':'holdout',face=failed.faces[failure.face];
    require(failure.phase===phase&&Number.isFinite(failure.field)&&failure.residualMeters===Math.abs(failure.field)
      &&failure.thresholdMeters===(phase==='training'?face.trainingThresholdMeters:face.limitMeters)
      &&failure.residualMeters>failure.thresholdMeters,'actual failed sample/threshold');
    perFace[failure.face][phase]++;selected.add(failure.face);
  }
  require(selected.size>0&&selected.size===failed.failedFaces,'unique failed-face selection');
  perFace.forEach((counts,i)=>require(counts.training===failed.faces[i].trainingFailures&&counts.holdout===failed.faces[i].holdoutFailures,'failed census per-face counts'));
  require(perFace.reduce((s,c)=>s+c.training,0)===failed.trainingFailures&&perFace.reduce((s,c)=>s+c.holdout,0)===failed.holdoutFailures,'failed sample totals');
  const failures=[...selected].sort((a,b)=>a-b),newN=n+failures.length,newT=t+2*failures.length;
  const priorTotal=debit+16*t,worstCaseTotal=priorTotal+12*failures.length+16*newT;
  require(newT<=32768&&newN<=131072&&worstCaseTotal<=250000,'full one-shot repair/second census budget');
  const plannedBytes=93*newN+22*newT;require(plannedBytes<=64*1024*1024,'repair typed geometry/scratch cap');
  // All report/source/geometry pinning and full-plan admission precede samples.
  const surface=createPackedReliefSurface(packet),context=structuredClone(fixture.descriptor.frame);
  const radial=context.cameraPosition.map((v,k)=>v-context.bodyCenter[k]),length=Math.hypot(...radial);
  require(Number.isFinite(length)&&length>0,'nonzero camera radial');
  const up=radial.map(v=>v/length),center=context.cameraPosition.map((v,k)=>v-up[k]*(context.bodyRadius+context.cameraHeight));
  const solves=[];let solveQueries=0;
  for(const face of failures){
    const ids=Array.from(old.mesh.indices.subarray(face*3,face*3+3));
    const local=[0,1,2].map(k=>ids.reduce((sum,id)=>sum+old.mesh.positions[id*3+k]/3,0));
    const world=local.map((x,k)=>old.frame.anchor[k]+x),delta=world.map((x,k)=>x-center[k]),distance=Math.hypot(...delta);
    require(Number.isFinite(distance)&&distance>0,'finite radial centroid direction');
    const latitude=Math.asin(Math.max(-1,Math.min(1,delta[1]/distance)))*180/Math.PI;
    const longitude=Math.atan2(delta[0],delta[2])*180/Math.PI;
    let faceCalls=0;
    const solved=solvePackedReliefRadial({context,center,latitude,longitude,maxIterations:12,tolerance:1e-4,
      sample(position,frame){
        require(faceCalls<12&&priorTotal+solveQueries+16*newT<250000,'immediate solve/census reserve');
        faceCalls++;solveQueries++;return surface.samplePosition(position,frame);
      }});
    require(faceCalls===solved.sampleCalls,'actual solve counters');
    const id=n+solves.length,stored=solved.position.map((x,k)=>x-old.frame.anchor[k]);
    require(stored.every(Number.isFinite),'finite stored centroid');
    solves.push({parentFace:face,newVertex:id,originalVertices:ids,latitude,longitude,iterations:solved.iterations,
      sourceQueries:faceCalls,fieldAtSolvedWorldPosition:solved.field,solvedWorldPosition:solved.position,
      storedLocalPosition:stored,worldRoundtripDelta:stored.map((x,k)=>old.frame.anchor[k]+x-solved.position[k])});
  }
  const conforming=applyConformingCentroidGeometry({conforming:old,solves,tileFrames,solveQueries,
    failedCensusSHA256:failedSHA,oldFieldGeometrySHA256:oldHash});
  const repairReport=freeze({attempt:1,failedCensusSHA256:failedSHA,oldFieldGeometrySHA256:oldHash,
    newFieldGeometrySHA256:fieldGeometryHash(conforming),selectedFaces:failures,oldVertices:n,newVertices:newN,oldFaces:t,newFaces:newT,
    originalPreparationCalls:debit,priorFailedCensusCalls:16*t,actualSolveQueries:solveQueries,
    worstCasePlannedTotal:worstCaseTotal,totalBeforeSecondCensus:priorTotal+solveQueries,secondCensusPlannedQueries:16*newT,
    solveMaxIterations:12,solveTolerance:1e-4,solves,originalVerticesUnchanged:true,originalEdgesUnchanged:true,
    allSourceValidationInvalidated:true,worldSelfIntersectionProven:false,sourceAuthenticityProven:false,currentGenerationProven:false,
    continuousAccepted:false,firstRootAccepted:false,physicsAccepted:false,gpuCertified:false,runtimeAdmitted:false,fpsAccepted:false});
  const extraDebits=freeze({failedCensus:{reportSHA256:failedSHA,fieldGeometrySHA256:oldHash,triangles:t,sourceQueries:16*t},
    centroidSolves:{receiptSHA256:sha(JSON.stringify(repairReport)),failedFaces:failures.length,sourceQueries:solveQueries}});
  return {conforming,repairReport,extraDebits,failedCensus:freeze(failed)};
}

/** No preparation or old recensus: capture -> pinned report -> one repair -> one new census. */
export function runConformingTerrainCentroidRepair(captureDirectory,failedReportPath,outputPath){
  require([captureDirectory,failedReportPath,outputPath].every(x=>typeof x==='string'&&x.trim()),'explicit capture/failed-report/NEW output paths');
  const output=resolve(outputPath);require(!existsSync(output)&&statSync(dirname(output)).isDirectory(),'new output file in existing directory');
  const root=resolve(captureDirectory),manifestPath=join(root,'terrain-meshes.json'),binaryPath=join(root,'terrain-meshes.bin');
  require(statSync(manifestPath).size<=4*1024*1024&&statSync(binaryPath).size<=64*1024*1024
    &&statSync(failedReportPath).size<=64*1024*1024,'bounded saved inputs');
  const manifestBytes=readFileSync(manifestPath),binary=readFileSync(binaryPath),manifest=JSON.parse(manifestBytes);
  require(manifest.binaryFile==='terrain-meshes.bin','fixed binary filename');
  const captured=decodeTerrainMeshes(binary,manifest),fixture=loadPartitionedTerrainFixture();
  const old=conformTerrainBoundaries({tiles:captured.tiles,extents:captured.report.rows.map(({index,latitude,longitude})=>({index,latitude,longitude}))});
  const inputHashes={captureManifestSHA256:sha(manifestBytes),captureBinarySHA256:sha(binary)};
  const repaired=repairConformingTerrainCentroids({conforming:old,fixture,preparation:captured.report,inputHashes,
    failedReportBytes:readFileSync(failedReportPath),tileFrames:Array.from({length:16},(_,i)=>captured.tiles.find(t=>t.index===i)?.tile.frame)});
  const validation=validateConformingTerrainField({conforming:repaired.conforming,fixture,preparation:captured.report,inputHashes,extraDebits:repaired.extraDebits});
  const report={status:validation.status,repair:repaired.repairReport,failedCensus:repaired.failedCensus,validation,
    parentFaceIndices:Array.from(repaired.conforming.parentFaceIndices)};
  writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});return {report,conforming:repaired.conforming};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {report}=runConformingTerrainCentroidRepair(process.argv[2],process.argv[3],process.argv[4]);
  console.log(JSON.stringify({status:report.status,selectedFaces:report.repair.selectedFaces,
    actualSolveQueries:report.repair.actualSolveQueries,newCensusQueries:report.validation.newSourceQueries,
    totalSourceCalls:report.validation.totalSourceCalls,failedFaces:report.validation.failedFaces}));
}
