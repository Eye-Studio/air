import {existsSync,mkdirSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {dirname,resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {preparePooledTerrainProbe} from './pooled-terrain-preparation-probe.mjs';
import {encodeTerrainMeshes,decodeTerrainMeshes,terrainMeshSHA256} from './terrain-mesh-capture.mjs';
import {analyzeTerrainMeshSeams} from './terrain-mesh-seams.mjs';

/** Synthetic callers may persist an existing result without preparing again.
 * All filenames in durable metadata are relative; no private host paths.
 */
function preflight(directory){
  if(typeof directory!=='string'||!directory.trim())throw TypeError('Explicit new output directory required');
  const root=resolve(directory);
  if(existsSync(root))throw Error('Output directory must not already exist');
  if(!statSync(dirname(root)).isDirectory())throw Error('Output parent must be a directory');
  return root;
}
export function persistPooledTerrainSeams(result,directory){
  const root=preflight(directory),capture=encodeTerrainMeshes(result);
  // A new directory plus wx files prevents accidental evidence replacement.
  mkdirSync(root);
  const binaryName='terrain-meshes.bin',manifestName='terrain-meshes.json',reportName='seams.json';
  writeFileSync(join(root,binaryName),capture.binary,{flag:'wx'});
  const readback=readFileSync(join(root,binaryName));
  const manifest={...capture.manifest,binaryFile:binaryName};
  const manifestBytes=Buffer.from(JSON.stringify(manifest,null,2));
  writeFileSync(join(root,manifestName),manifestBytes,{flag:'wx'});
  const manifestReadback=readFileSync(join(root,manifestName));
  if(terrainMeshSHA256(manifestReadback)!==terrainMeshSHA256(manifestBytes))throw Error('Manifest readback hash mismatch');
  const decoded=decodeTerrainMeshes(readback,JSON.parse(manifestReadback));
  const files={binary:binaryName,binarySHA256:terrainMeshSHA256(readback),manifest:manifestName,
    manifestSHA256:terrainMeshSHA256(manifestBytes)};
  let seams;
  try{seams=analyzeTerrainMeshSeams(decoded);}catch(error){
    // The validated mesh capture survives even if seam topology is malformed.
    writeFileSync(join(root,reportName),JSON.stringify({status:'seam-validation-failed',error:String(error.message),
      files,preparation:decoded.report,readbackVerified:true,scalarSourceQueries:0,
      capturePublished:true,seamAnalysisCompleted:false,
      seamsAccepted:false,coverageAccepted:false,continuousAccepted:false,firstRootAccepted:false,
      physicsAccepted:false,gpuCertified:false,fpsAccepted:false,runtimeAdmitted:false},null,2),{flag:'wx'});
    throw error;
  }
  const report={...seams,files,preparation:decoded.report,
    capturePublished:true,seamAnalysisCompleted:true,readbackVerified:true,geometryBytes:readback.byteLength};
  writeFileSync(join(root,reportName),JSON.stringify(report,null,2),{flag:'wx'});
  return {report,manifest};
}

export function preparePooledTerrainSeamProbe(directory,{prepare=preparePooledTerrainProbe}={}){
  preflight(directory);
  if(typeof prepare!=='function')throw TypeError('Preparation callback required');
  return persistPooledTerrainSeams(prepare(),directory);
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {report}=preparePooledTerrainSeamProbe(process.argv[2]);
  console.log(JSON.stringify({status:report.status,preparedTiles:report.preparation.preparedTiles,
    geometryBytes:report.geometryBytes,analyzedNeighborPairs:report.analyzedNeighborPairs,
    analyzedInternalCorners:report.analyzedInternalCorners,maxSeparationMeters:report.maxSeparationMeters,
    mismatchedNeighborPartitions:report.mismatchedNeighborPartitions,scalarSourceQueries:report.scalarSourceQueries}));
}
