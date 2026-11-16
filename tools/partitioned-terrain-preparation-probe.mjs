import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {describeAdaptiveReliefRhiPatch} from './helpers/adaptive-relief-rhi-patch.mjs';
import {prepareAdaptivePackedReliefTile} from '../engine/world/packed-relief-tile-adaptive.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';

const ARCHIVE='b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5';
const sha=b=>createHash('sha256').update(b).digest('hex');
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const TOTAL=Object.freeze({maxSampleCalls:250000,maxTriangles:32768});
const PER_TILE=Object.freeze({initialSegments:8,targetErrorMeters:.05,maxSampleCalls:15625,
  maxTriangles:2048,maxRounds:8,maxIterations:12,tolerance:1e-4,maxLocalMeters:65536});

/** Extraction only: never runs the original one-tile preparation probe. */
export function loadPartitionedTerrainFixture(){
  const archive=readFileSync(new URL('../docs/evidence/adaptive-terrain-full-rhi-20261115.zip',import.meta.url));
  assert.equal(sha(archive),ARCHIVE,'Authenticated terrain preparation fixture');
  const files=unzipSync(archive),json=n=>JSON.parse(Buffer.from(files['probe/'+n]));
  const metadata=json('fixture.json'),settings=json('input-settings.json'),v=settings.view,xyz=p=>[p.x,p.y,p.z];
  const u=new Float32Array(124);u.set(xyz(v.camPos),4);u.set(xyz(v.bodyCenter),56);
  u[59]=v.cameraHeight;u[89]=settings.frame.gravityBodyRadius??metadata.radius;
  const bytes=Uint8Array.from(files['probe/global-relief.bin']),packet=new Float32Array(bytes.buffer);
  const original=describeAdaptiveReliefRhiPatch({frame:u,metadata,scene:{relief:packet}});
  const centerLatitude=(original.latitude[0]+original.latitude[1])/2,centerLongitude=(original.longitude[0]+original.longitude[1])/2;
  const latitudeHalfSpan=5000/original.frame.bodyRadius*180/Math.PI;
  const longitudeHalfSpan=latitudeHalfSpan/Math.cos(centerLatitude*Math.PI/180);
  const descriptor={...original,latitude:[centerLatitude-latitudeHalfSpan,centerLatitude+latitudeHalfSpan],
    longitude:[centerLongitude-longitudeHalfSpan,centerLongitude+longitudeHalfSpan]};
  const view={cameraPosition:xyz(v.camPos),forward:xyz(v.camForward),right:xyz(v.camRight),up:xyz(v.camUp),
    width:v.width,height:v.height,fov:settings.frame.fov,pixels:.25,minimumMeters:.05,maximumMeters:1};
  return {packet,descriptor,view,provenance:freeze({archiveSHA256:ARCHIVE,packetSHA256:sha(bytes),packetBytes:bytes.byteLength,
    sourceVersion:packet[0],preparationFrameSHA256:sha(new Uint8Array(u.buffer)),preparationFrame:structuredClone(original.frame),
    authoredExtent:{halfExtentMeters:5000,approximateWidthMeters:10000,approximateHeightMeters:10000,
      centerLatitude,centerLongitude,latitude:descriptor.latitude.slice(),longitude:descriptor.longitude.slice()}})};
}

/** One fixed partition, CPU reference preparation only. Independent tile edges
 * are not stitched or qualified as continuous coverage. Failed attempts consume
 * their entire reserved triangle allowance. Source calls optionally use a
 * remaining-equal pool; triangle reservations are never recycled.
 */
export function preparePartitionedTerrain({descriptor,surface,view,prepareTile=prepareAdaptivePackedReliefTile,
  callAllocation='fixed-equal',...extra}={}){
  if(Object.keys(extra).length||typeof prepareTile!=='function')throw TypeError('Fixed partition configuration required');
  if(!['fixed-equal','remaining-equal'].includes(callAllocation))throw TypeError('Explicit supported call allocation required');
  const pooled=callAllocation==='remaining-equal';
  for(const axis of ['latitude','longitude']){
    const a=descriptor?.[axis];if(!Array.isArray(a)||a.length!==2||!Array.from(a).every(Number.isFinite)||!(a[1]>a[0]))
      throw TypeError('Ordered finite partition extent required');
  }
  if(descriptor.latitude[0]<-85||descriptor.latitude[1]>85||descriptor.longitude[0]<-180
    ||descriptor.longitude[1]>180||descriptor.longitude[1]-descriptor.longitude[0]>=180)
    throw RangeError('Nonpolar nonwrapping partition required');
  if(surface?.referenceOnly!==true||surface.runtimeAdmitted!==false||typeof surface.samplePosition!=='function')
    throw TypeError('Explicit reference surface required');
  if(view?.pixels!==.25||view.minimumMeters!==.05||view.maximumMeters!==1)
    throw TypeError('Original projected-error policy required');
  const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
  if(!['cameraPosition','forward','right','up'].every(k=>vector(view[k]))
    ||!vector(descriptor.frame?.cameraPosition)||!vector(descriptor.frame?.bodyCenter)
    ||!Number.isFinite(descriptor.frame.bodyRadius)||descriptor.frame.bodyRadius<1e5
    ||!Number.isFinite(descriptor.frame.cameraHeight)||!(descriptor.frame.bodyRadius+descriptor.frame.cameraHeight>0))
    throw TypeError('Finite original frame and view required');
  const viewSnapshot=structuredClone(view),policy=createTerrainViewError(viewSnapshot),frame=structuredClone(descriptor.frame);
  const latitude=descriptor.latitude.slice(),longitude=descriptor.longitude.slice();
  const xs=Array.from({length:5},(_,i)=>i===4?longitude[1]:longitude[0]+(longitude[1]-longitude[0])*i/4);
  const ys=Array.from({length:5},(_,i)=>i===4?latitude[0]:latitude[1]-(latitude[1]-latitude[0])*i/4);
  const rows=[],tiles=[];let totalSampleCalls=0,totalRounds=0,totalRoundTriangleVisits=0;
  for(let y=0;y<4;y++)for(let x=0;x<4;x++){
    const index=y*4+x,extent={latitude:[ys[y+1],ys[y]],longitude:[xs[x],xs[x+1]]};
    const remainingCalls=TOTAL.maxSampleCalls-totalSampleCalls;
    const sampleCap=pooled?Math.floor(remainingCalls/(16-index)):PER_TILE.maxSampleCalls;
    let calls=0;
    const counted={referenceOnly:true,runtimeAdmitted:false,samplePosition(...args){
      if(calls>=sampleCap||totalSampleCalls>=TOTAL.maxSampleCalls)throw RangeError('Partition sample budget exceeded');
      calls++;totalSampleCalls++;return surface.samplePosition(...args);
    }};
    const result=prepareTile({...descriptor,...extent,frame:structuredClone(frame),surface:counted,
      ...PER_TILE,maxSampleCalls:sampleCap,triangleErrorLimit:policy});
    assert.ok(['budget-exhausted','validation-failed','sampled-local-target-met'].includes(result.status));
    assert.equal(result.referenceOnly,true);assert.equal(result.runtimeAdmitted,false);assert.equal(result.gpuCertified,false);
    assert.equal(result.errorPolicyKey,policy.viewKey);
    assert.ok(Array.isArray(result.rounds)&&result.rounds.length<=PER_TILE.maxRounds);
    assert.equal(result.totalSampleCalls,calls,'Builder and independent sample counters must agree');
    for(const round of result.rounds)assert.ok(Number.isSafeInteger(round.triangleCount)&&round.triangleCount>=0&&round.triangleCount<=PER_TILE.maxTriangles);
    totalRounds+=result.rounds.length;totalRoundTriangleVisits+=result.rounds.reduce((sum,r)=>sum+r.triangleCount,0);
    const tile=result.tile,triangles=tile?.metadata.triangleCount;
    const successful=result.status==='sampled-local-target-met'&&tile!==null&&tile!==undefined;
    if(successful){
      assert.equal(result.referenceOnly,true);assert.equal(result.runtimeAdmitted,false);assert.equal(result.gpuCertified,false);
      assert.equal(result.errorPolicyKey,policy.viewKey);assert.equal(result.validation?.aboveTarget,0);
      assert.ok(Number.isSafeInteger(triangles)&&triangles>0&&triangles<=PER_TILE.maxTriangles);
      assert.equal(tile.mesh.indices.length,triangles*3);assert.equal(result.validation.samples,triangles*3);
      assert.equal(tile.metadata.referenceOnly,true);assert.equal(tile.metadata.runtimeAdmitted,false);
      assert.equal(tile.metadata.interiorErrorCertified,false);
      tiles.push(Object.freeze({index,row:y,column:x,tile,validation:result.validation,errorPolicyKey:policy.viewKey}));
    }else assert.ok(!tile,'Unvalidated tile cannot be returned as prepared');
    const last=result.rounds.at(-1),holdoutSamples=result.validation?.samples??(last?.badTriangles>0?0:null);
    rows.push({index,row:y,column:x,...extent,status:result.status,reason:result.reason??null,successful,
      sampleCalls:calls,triangleAllowanceCharged:PER_TILE.maxTriangles,
      ...(pooled?{sampleCallAllowance:sampleCap,sourceCallsRemainingBefore:remainingCalls}:{}),
      outputTriangles:successful?triangles:0,lastCompletedRoundTriangles:last?.triangleCount??null,
      completedRounds:result.rounds.length,rounds:result.rounds,holdoutSamples,
      holdoutCountScope:result.validation?'completed':holdoutSamples===0?'not-started':'unavailable/partial; calls included',
      validation:result.validation??null,tile:successful?{metadata:tile.metadata,frame:tile.frame}:null});
  }
  const outputTriangles=rows.reduce((sum,r)=>sum+r.outputTriangles,0),charged=rows.reduce((sum,r)=>sum+r.triangleAllowanceCharged,0);
  assert.ok(totalSampleCalls<=TOTAL.maxSampleCalls&&charged<=TOTAL.maxTriangles&&outputTriangles<=charged);
  const report=freeze({status:tiles.length===16?'prepared-reference-only':tiles.length?'partial-reference-only':'no-tiles-prepared',
    attempts:16,partition:{columns:4,rows:4,order:'north-to-south rows; west-to-east columns'},
    budget:{...TOTAL},perTileBudget:{...PER_TILE,...(pooled?{maxSampleCalls:null}:{})},
    allocation:pooled?'Remaining equal source-call shares from actual debits, no retry; fixed full triangle reservations, no recycling'
      :'Fixed equal shares, no transfer/retry; failed attempts charged full triangle allowance',
    ...(pooled?{callAllocation,sampleCallAllowanceRule:'floor((250000-totalActualCalls)/(16-index))'}:{}),
    view:viewSnapshot,viewKey:policy.viewKey,extent:{latitude,longitude},
    totalSampleCalls,outputTriangles,totalTriangleAllowanceCharged:charged,
    failedTriangleAllowanceCharged:rows.filter(r=>!r.successful).length*PER_TILE.maxTriangles,
    totalRounds,roundCountScope:'Completed rounds including failed attempts; interrupted phases not exposed by builder',
    totalRoundAllowance:128,totalRoundTriangleVisits,
    completedHoldoutSamples:rows.reduce((sum,r)=>sum+(r.validation?.samples??0),0),
    preparedTiles:tiles.length,missing:rows.filter(r=>!r.successful).map(r=>({index:r.index,row:r.row,column:r.column,status:r.status,reason:r.reason})),rows,
    referenceOnly:true,runtimeAdmitted:false,seamsAccepted:false,coverageAccepted:false,continuousAccepted:false,
    firstRootAccepted:false,physicsAccepted:false,gpuCertified:false,fpsAccepted:false,ordinaryAccepted:false,
    scope:'Independent CPU finite-sample tiles only; not seams, complete coverage, continuous/root accuracy, GPU qualification or FPS.'});
  return {report,tiles:Object.freeze(tiles),policy};
}

export function preparePartitionedTerrainProbe(){
  const input=loadPartitionedTerrainFixture();
  const result=preparePartitionedTerrain({surface:createPackedReliefSurface(input.packet),
    descriptor:input.descriptor,view:input.view});
  return {...result,report:freeze({...result.report,...input.provenance})};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {report}=preparePartitionedTerrainProbe();
  if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({status:report.status,attempts:report.attempts,preparedTiles:report.preparedTiles,
    missing:report.missing,totalSampleCalls:report.totalSampleCalls,outputTriangles:report.outputTriangles,
    totalTriangleAllowanceCharged:report.totalTriangleAllowanceCharged,totalRounds:report.totalRounds,
    completedHoldoutSamples:report.completedHoldoutSamples}));
}
