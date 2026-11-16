import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {applyConformingCentroidGeometry} from '../engine/world/conforming-terrain-centroid-geometry.mjs';
import {conformTerrainBoundaries} from '../engine/world/conforming-terrain-boundary.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';
import {decodeTerrainMeshes} from './terrain-mesh-capture.mjs';
import {fieldGeometryHash} from './conforming-terrain-field-validation.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const require=(ok,message)=>{if(!ok)throw RangeError('Conforming restore: '+message);};
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const hashPattern=/^[0-9a-f]{64}$/;
const streamTypes={f64:Float64Array,f32:Float32Array,u32:Uint32Array,u8:Uint8Array};
const streamCatalog=[['positions','f64',8,'setFloat64','mesh'],['normals','f32',4,'setFloat32','mesh'],
  ['uvs','f32',4,'setFloat32','mesh'],['indices','u32',4,'setUint32','mesh'],
  ['geographicCoordinates','f64',8,'setFloat64'],['geometricIDs','u32',4,'setUint32'],
  ['ownerTileIndices','u8',1,'setUint8'],['ownerVertexIndices','u32',4,'setUint32'],
  ['inputTileIndices','u8',1,'setUint8'],['inputTriangleIndices','u32',4,'setUint32'],
  ['parentFaceIndices','u32',4,'setUint32'],['validationInvalidated','u8',1,'setUint8']];

/** Frame JSON + ordered named/type/length headers and explicit LE bytes.
 * Integrity fingerprint, not authenticity/current-generation authority.
 */
export function conformingTerrainStreamsSHA256(result){
  const hash=createHash('sha256').update(JSON.stringify(result.frame));let total=0;
  for(const [name,type,size,set,owner]of streamCatalog){
    const a=owner==='mesh'?result.mesh[name]:result[name];
    require(a instanceof streamTypes[type]&&a.constructor===streamTypes[type]
      &&!(typeof SharedArrayBuffer!=='undefined'&&a.buffer instanceof SharedArrayBuffer)
      &&a.every(Number.isFinite),'exact finite unshared full-hash stream '+name);
    total+=a.length*size;require(total<=64*1024*1024,'full-hash byte cap');
    hash.update(JSON.stringify({name,type,length:a.length}));
    const bytes=new Uint8Array(a.length*size),view=new DataView(bytes.buffer);
    a.forEach((x,i)=>view[set](i*size,x,true));hash.update(bytes);
  }
  return hash.digest('hex');
}

/** Low-level replay against an already rebuilt base and its capture authority.
 * Stable file loader below obtains these from decode+conform, never preparation.
 */
export function restoreConformingCentroidGeometry({base,preparation,tileFrames,inputHashes,receiptBytes}={}){
  require(receiptBytes instanceof Uint8Array&&receiptBytes.byteLength<=64*1024*1024
    &&!(typeof SharedArrayBuffer!=='undefined'&&receiptBytes.buffer instanceof SharedArrayBuffer),'bounded receipt bytes');
  const receiptSHA=sha(receiptBytes),receipt=JSON.parse(new TextDecoder().decode(receiptBytes));
  const {repair,failedCensus:failed,validation}=receipt;
  require(repair&&failed&&validation&&receipt.status==='finite-sample-passed-reference-only'
    &&validation.status===receipt.status,'archived all-pass census required');
  const n=base?.mesh?.positions?.length/3,t=base?.mesh?.indices?.length/3;
  require(Number.isInteger(n)&&n>=3&&n<=131072&&Number.isInteger(t)&&t>0&&t<=32768,'bounded base geometry');
  const oldHash=fieldGeometryHash(base);
  require(repair.attempt===1&&base.metadata?.repairAttempt===undefined&&base.metadata.sourceQueries===0
    &&repair.oldFieldGeometrySHA256===oldHash&&failed.inputHashes?.fieldGeometrySHA256===oldHash,'original base generation/hash');
  require(repair.oldVertices===n&&repair.oldFaces===t&&repair.solveMaxIterations===12&&repair.solveTolerance===1e-4,'fixed repair contract');
  const policy=createTerrainViewError(preparation.view);
  for(const evidence of [failed,validation]){
    for(const key of ['captureManifestSHA256','captureBinarySHA256'])require(hashPattern.test(inputHashes?.[key])
      &&evidence.inputHashes?.[key]===inputHashes[key],'capture identity '+key);
    for(const key of ['packetSHA256','archiveSHA256','preparationFrameSHA256'])require(hashPattern.test(preparation[key])
      &&evidence.inputHashes?.[key]===preparation[key],'source identity '+key);
    assert.deepEqual(evidence.preparationFrame,preparation.preparationFrame,'Source frame changed');
    assert.deepEqual(evidence.view,preparation.view,'Source view changed');
    require(evidence.viewKey===preparation.viewKey&&evidence.viewKey===policy.viewKey
      &&evidence.sourceVersion===preparation.sourceVersion,'source/view policy identity');
    require(evidence.gpuCertified===false&&evidence.runtimeAdmitted===false&&evidence.continuousAccepted===false
      &&evidence.firstRootAccepted===false&&evidence.physicsAccepted===false,'finite-only evidence');
  }
  require(preparation.view.pixels===.25&&preparation.view.minimumMeters===.05&&preparation.view.maximumMeters===1
    &&preparation.budget?.maxSampleCalls===250000&&preparation.budget.maxTriangles===32768
    &&preparation.perTileBudget?.tolerance===1e-4,'unchanged source/error/budget policy');
  require(Array.isArray(tileFrames)&&tileFrames.length===16,'captured tile frames');
  tileFrames.forEach((frame,i)=>assert.deepEqual(frame,preparation.rows?.[i]?.tile?.frame,'Captured tile frame changed'));
  const debit=preparation.totalSampleCalls;
  require(Number.isSafeInteger(debit)&&debit>=0&&failed.originalPreparationCalls===debit&&failed.triangles===t
    &&failed.newSourceQueries===16*t&&failed.totalSourceCalls===debit+16*t&&failed.extraDebits===undefined
    &&failed.allSamplesEvaluated===true&&failed.status==='finite-sample-failed','first failed census debit');
  require(Array.isArray(repair.solves)&&Array.isArray(repair.selectedFaces)&&repair.solves.length>0
    &&repair.solves.length===repair.selectedFaces.length,'stored repair projections');
  const k=repair.solves.length,newT=t+2*k,newN=n+k;
  require(repair.newFaces===newT&&repair.newVertices===newN&&newT<=32768&&newN<=131072,'new geometry counts');
  const uniqueFailed=[...new Set(failed.failures?.map(f=>f.face))].sort((a,b)=>a-b);
  assert.deepEqual(uniqueFailed,repair.selectedFaces,'Selected faces differ from failed census');
  require(uniqueFailed.length===failed.failedFaces&&Array.isArray(failed.faces)&&failed.faces.length===t,'complete old failed-face evidence');
  let solveQueries=0;
  repair.solves.forEach((s,i)=>{
    require(s.parentFace===repair.selectedFaces[i]&&s.newVertex===n+i&&Number.isInteger(s.iterations)
      &&s.iterations>=1&&s.iterations<=12&&s.sourceQueries===s.iterations&&Number.isFinite(s.fieldAtSolvedWorldPosition)
      &&Math.abs(s.fieldAtSolvedWorldPosition)<=1e-4&&vector(s.storedLocalPosition)&&vector(s.solvedWorldPosition)
      &&vector(s.worldRoundtripDelta),'stored successful solve record');
    assert.deepEqual(s.worldRoundtripDelta,s.storedLocalPosition.map((x,j)=>base.frame.anchor[j]+x-s.solvedWorldPosition[j]),'Stored local/world metadata drift');
    solveQueries+=s.sourceQueries;
  });
  const extra=validation.extraDebits;
  require(extra?.failedCensus?.reportSHA256===repair.failedCensusSHA256&&hashPattern.test(repair.failedCensusSHA256)
    &&extra.failedCensus.fieldGeometrySHA256===oldHash&&extra.failedCensus.triangles===t&&extra.failedCensus.sourceQueries===16*t
    &&extra.centroidSolves?.receiptSHA256===sha(JSON.stringify(repair))&&extra.centroidSolves.failedFaces===k
    &&extra.centroidSolves.sourceQueries===solveQueries,'bound historical extra-debit receipts');
  require(repair.originalPreparationCalls===debit&&repair.priorFailedCensusCalls===16*t&&repair.actualSolveQueries===solveQueries
    &&repair.totalBeforeSecondCensus===debit+16*t+solveQueries&&repair.secondCensusPlannedQueries===16*newT
    &&repair.worstCasePlannedTotal===debit+16*t+12*k+16*newT&&repair.worstCasePlannedTotal<=250000,'repair ledger');
  const historicalTotal=debit+16*t+solveQueries+16*newT;
  require(validation.originalPreparationCalls===debit&&validation.extraSourceQueries===16*t+solveQueries
    &&validation.newSourceQueries===16*newT&&validation.totalSourceCalls===historicalTotal&&historicalTotal<=250000
    &&validation.sourceSolves===k&&validation.preparationRuns===0,'second census ledger');
  require(validation.triangles===newT&&validation.trainingSamples===13*newT&&validation.holdoutSamples===3*newT
    &&validation.allSamplesEvaluated===true&&validation.trainingFailures===0&&validation.holdoutFailures===0
    &&validation.failedFaces===0&&validation.trainingFailedFaces===0&&validation.holdoutFailedFaces===0
    &&Array.isArray(validation.failures)&&validation.failures.length===0&&Array.isArray(validation.faces)&&validation.faces.length===newT,'complete all-pass finite census');
  const conforming=applyConformingCentroidGeometry({conforming:base,solves:repair.solves,tileFrames,solveQueries,
    failedCensusSHA256:repair.failedCensusSHA256,oldFieldGeometrySHA256:oldHash});
  const restoredHash=fieldGeometryHash(conforming);
  require(restoredHash===repair.newFieldGeometrySHA256&&restoredHash===validation.inputHashes.fieldGeometrySHA256,'BOTH archived new geometry hashes must match');
  assert.deepEqual(Array.from(conforming.parentFaceIndices),receipt.parentFaceIndices,'Parent face lineage changed');
  validation.faces.forEach((face,i)=>{
    require(face.face===i&&face.inputTile===conforming.inputTileIndices[i]&&face.inputTriangle===conforming.inputTriangleIndices[i],'restored face lineage');
    const triangle=Array.from(conforming.mesh.indices.subarray(i*3,i*3+3),id=>Array.from(conforming.mesh.positions.subarray(id*3,id*3+3)));
    const limit=policy({triangle,frame:conforming.frame}),threshold=Math.max(1e-4,limit*.8);
    require(face.limitMeters===limit&&face.trainingThresholdMeters===threshold&&face.trainingSamples===13&&face.holdoutSamples===3
      &&face.trainingFailures===0&&face.holdoutFailures===0&&Number.isFinite(face.trainingMaxResidualMeters)
      &&face.trainingMaxResidualMeters>=0&&face.trainingMaxResidualMeters<=threshold&&Number.isFinite(face.holdoutMaxResidualMeters)
      &&face.holdoutMaxResidualMeters>=0&&face.holdoutMaxResidualMeters<=limit,'archived current-limit finite pass');
  });
  const report=freeze({status:'restored-geometry-reference-only',inputHashes:{captureManifestSHA256:inputHashes.captureManifestSHA256,
    captureBinarySHA256:inputHashes.captureBinarySHA256,repairReceiptSHA256:receiptSHA},
    oldFieldGeometrySHA256:oldHash,fieldGeometrySHA256:restoredHash,fullStreamSHA256:conformingTerrainStreamsSHA256(conforming),
    fullStreamHashFormat:'frame-JSON then named/type/length headers + F64/F32/U32/U8 little-endian streams',
    vertices:newN,triangles:newT,viewKey:validation.viewKey,sourceVersion:validation.sourceVersion,
    historicalLedger:{originalPreparationCalls:debit,failedCensusQueries:16*t,centroidSolveQueries:solveQueries,
      secondCensusQueries:16*newT,totalSourceCalls:historicalTotal},
    restorationSourceQueries:0,restorationSolves:0,restorationPreparationRuns:0,restorationCensusRuns:0,
    archivedFiniteSampleEvidenceMatched:true,sourceAuthenticityProven:false,currentGenerationProven:false,
    continuousAccepted:false,firstRootAccepted:false,physicsAccepted:false,gpuCertified:false,runtimeAdmitted:false,fpsAccepted:false,
    scope:'Zero-query deterministic replay; archived finite evidence is not current publication or GPU authority'});
  return {conforming,report};
}

/** Stable lazy loader for future RHI tools; no source fixture or solver call. */
export function restoreConformingTerrainGeometry(captureDirectory,repairReceiptPath){
  require([captureDirectory,repairReceiptPath].every(x=>typeof x==='string'&&x.trim()),'explicit capture and repair receipt paths');
  const root=resolve(captureDirectory),manifestPath=join(root,'terrain-meshes.json'),binaryPath=join(root,'terrain-meshes.bin');
  require(statSync(manifestPath).size<=4*1024*1024&&statSync(binaryPath).size<=64*1024*1024
    &&statSync(repairReceiptPath).size<=64*1024*1024,'bounded saved files');
  const manifestBytes=readFileSync(manifestPath),binary=readFileSync(binaryPath),manifest=JSON.parse(manifestBytes);
  require(manifest.binaryFile==='terrain-meshes.bin','fixed relative binary filename');
  const captured=decodeTerrainMeshes(binary,manifest),base=conformTerrainBoundaries({tiles:captured.tiles,
    extents:captured.report.rows.map(({index,latitude,longitude})=>({index,latitude,longitude}))});
  return restoreConformingCentroidGeometry({base,preparation:captured.report,
    tileFrames:Array.from({length:16},(_,i)=>captured.tiles.find(t=>t.index===i)?.tile.frame),
    inputHashes:{captureManifestSHA256:sha(manifestBytes),captureBinarySHA256:sha(binary)},receiptBytes:readFileSync(repairReceiptPath)});
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const output=process.argv[4];
  if(output)require(!existsSync(output)&&statSync(dirname(resolve(output))).isDirectory(),'NEW output path required');
  const {report}=restoreConformingTerrainGeometry(process.argv[2],process.argv[3]);
  if(output)writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify(report));
}
