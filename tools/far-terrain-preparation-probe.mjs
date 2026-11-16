import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {describeAdaptiveReliefRhiPatch} from './helpers/adaptive-relief-rhi-patch.mjs';
import {prepareAdaptivePackedReliefTile} from '../engine/world/packed-relief-tile-adaptive.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {createTerrainProjectedError} from '../engine/world/terrain-projected-error.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';

const archiveSHA256='b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const freeze=value=>{
  if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}
  return value;
};
const budget=Object.freeze({initialSegments:8,targetErrorMeters:.05,maxTriangles:32768,
  maxSampleCalls:250000,maxRounds:8,maxIterations:12,tolerance:1e-4,maxLocalMeters:65536});

/** ONE authored 10km-wide target-centred tile, no retry/sweep or GPU work.
 * Same authenticated field and preparation frame as the existing frustum probe.
 * CLI prints JSON only; it does not write an evidence file or activate a host.
 */
export function prepareFarTerrainProbe({viewAware=false,diagnosticLimit=0,gradedSeed=false}={}){
  if(typeof viewAware!=='boolean')throw TypeError('Explicit view-aware policy switch required');
  if(typeof gradedSeed!=='boolean'||gradedSeed&&!viewAware)throw TypeError('Graded seed requires explicit view-aware policy');
  const archive=readFileSync(new URL('../docs/evidence/adaptive-terrain-full-rhi-20261115.zip',import.meta.url));
  assert.equal(sha(archive),archiveSHA256,'Authenticated terrain preparation fixture');
  const files=unzipSync(archive),json=name=>JSON.parse(Buffer.from(files['probe/'+name]));
  const metadata=json('fixture.json'),settings=json('input-settings.json'),v=settings.view,xyz=p=>[p.x,p.y,p.z];
  const u=new Float32Array(124);
  u.set(xyz(v.camPos),4);u.set(xyz(v.bodyCenter),56);u[59]=v.cameraHeight;u[89]=settings.frame.gravityBodyRadius??metadata.radius;
  const packetBytes=Uint8Array.from(files['probe/global-relief.bin']),packet=new Float32Array(packetBytes.buffer);
  const original=describeAdaptiveReliefRhiPatch({frame:u,metadata,scene:{relief:packet}});
  const centerLatitude=(original.latitude[0]+original.latitude[1])/2;
  const centerLongitude=(original.longitude[0]+original.longitude[1])/2;
  const halfExtentMeters=5000,radius=original.frame.bodyRadius;
  const latitudeHalfSpan=halfExtentMeters/radius*180/Math.PI;
  const longitudeHalfSpan=latitudeHalfSpan/Math.cos(centerLatitude*Math.PI/180);
  const descriptor={...original,latitude:[centerLatitude-latitudeHalfSpan,centerLatitude+latitudeHalfSpan],
    longitude:[centerLongitude-longitudeHalfSpan,centerLongitude+longitudeHalfSpan]};
  const view={cameraPosition:xyz(v.camPos),forward:xyz(v.camForward),right:xyz(v.camRight),up:xyz(v.camUp),
    width:v.width,height:v.height,fov:settings.frame.fov,pixels:.25,minimumMeters:.05,maximumMeters:1};
  const policy=(viewAware?createTerrainViewError:createTerrainProjectedError)(view);
  const knots=[0,.25,.45,.49,.5,.51,.55,.75,1];
  const initialParameters=gradedSeed?{u:knots,v:knots}:null;
  const result=prepareAdaptivePackedReliefTile({...descriptor,...budget,
    surface:createPackedReliefSurface(packet),triangleErrorLimit:policy,diagnosticLimit,initialParameters});
  const last=result.rounds.at(-1);
  const report=freeze({archiveSHA256,packetSHA256:sha(packetBytes),packetBytes:packetBytes.byteLength,
    sourceVersion:packet[0],preparationFrameSHA256:sha(new Uint8Array(u.buffer)),
    preparationFrame:structuredClone(original.frame),view:structuredClone(view),viewKey:policy.viewKey,
    authoredExtent:{halfExtentMeters,approximateWidthMeters:10000,approximateHeightMeters:10000,
      centerLatitude,centerLongitude,latitude:descriptor.latitude.slice(),longitude:descriptor.longitude.slice(),
      definition:'Spherical target-centred angular rectangle; longitude span corrected by centre latitude cosine.'},
    budget:{...budget},initialParameters,initialParameterKey:result.initialParameterKey??null,
    attempts:1,status:result.status,reason:result.reason,
    totalSampleCalls:result.totalSampleCalls,rounds:result.rounds,
    triangleCount:result.tile?.metadata.triangleCount??last?.triangleCount??null,
    vertexCount:result.tile?.metadata.vertexCount??last?.vertexCount??null,
    topologyCountScope:result.tile?'completed-tile':'last-completed-round; unfinished topology not exposed by builder',
    holdoutSamples:result.validation?.samples??(last?.badTriangles===0?null:0),
    holdoutCountScope:result.validation?'completed':last?.badTriangles===0?'incomplete; partial count not exposed':'not-started',
    validation:result.validation,tile:result.tile?{metadata:result.tile.metadata,frame:result.tile.frame}:null,
    ...(result.unresolved?{unresolved:result.unresolved}:{}),
    referenceOnly:true,runtimeAdmitted:false,coverageAccepted:false,continuousAccepted:false,
    firstRootAccepted:false,physicsAccepted:false,fpsAccepted:false,ordinaryAccepted:false,
    scope:'CPU finite-sample preparation only; extent is not raster coverage, continuous/first-root accuracy, GPU qualification or FPS evidence.'});
  return {report,result,policy,descriptor};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  console.log(JSON.stringify(prepareFarTerrainProbe({viewAware:process.argv.includes('--view-aware')}).report,null,2));
