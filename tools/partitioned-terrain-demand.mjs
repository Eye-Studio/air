import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {loadPartitionedTerrainFixture} from './partitioned-terrain-preparation-probe.mjs';
import {prepareAdaptivePackedReliefTile} from '../engine/world/packed-relief-tile-adaptive.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';
import {pointFieldFrameCoordinate} from '../engine/terrain/point-height-field.mjs';

const RECEIPT='281cb48063cf196308020c5332b266b3145b1bdc9754afd47cfd5399efc08c88';
const BUDGET=Object.freeze({initialSegments:8,targetErrorMeters:.05,maxSampleCalls:15625,
  maxTriangles:2048,maxRounds:8,maxIterations:12,tolerance:1e-4,maxLocalMeters:65536,diagnosticLimit:16});
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const sha=b=>createHash('sha256').update(b).digest('hex');

export function loadTerrainDemandFixture(){
  const input=loadPartitionedTerrainFixture();
  const bytes=readFileSync(new URL('../docs/evidence/partitioned-terrain-preparation-20261116.json',import.meta.url));
  assert.equal(sha(bytes),RECEIPT,'Exact original partition receipt required');
  const receipt=JSON.parse(bytes),row=receipt.rows[9];
  for(const key of ['archiveSHA256','packetSHA256','preparationFrameSHA256'])assert.equal(receipt[key],input.provenance[key]);
  assert.equal(receipt.viewKey,createTerrainViewError(input.view).viewKey);
  assert.equal(row.index,9);assert.equal(row.row,2);assert.equal(row.column,1);
  assert.equal(row.status,'budget-exhausted');assert.equal(row.reason,'sample-calls');assert.equal(row.sampleCalls,15625);
  const lat=input.descriptor.latitude,lon=input.descriptor.longitude;
  assert.deepEqual(row.latitude,[lat[1]-(lat[1]-lat[0])*3/4,lat[1]-(lat[1]-lat[0])*2/4]);
  assert.deepEqual(row.longitude,[lon[0]+(lon[1]-lon[0])/4,lon[0]+(lon[1]-lon[0])*2/4]);
  return {...input,receiptRow:freeze(structuredClone(row)),receiptSHA256:RECEIPT,
    descriptor:{...input.descriptor,latitude:row.latitude.slice(),longitude:row.longitude.slice()}};
}

/** Coordinates only: never samples a field, grid or height surface. The virtual
 * direction follows the same F64 reference graph as createPackedReliefSurface.
 * Grid/support proximity is descriptive, not proof of a discontinuity.
 */
export function terrainDemandBoundaryObserver(packet,frame){
  const cam=frame.cameraPosition.slice(),radial=cam.map((v,i)=>v-frame.bodyCenter[i]),length=Math.hypot(...radial);
  const up=radial.map(v=>v/length),radiusHeight=frame.bodyRadius+frame.cameraHeight;
  const width=packet[2],height=packet[3],fine=packet[9]!==0,fineX=packet[11],fineY=packet[12];
  const actor=packet[15],camera=packet[actor+37],moat=packet[actor+38];
  const frames=[actor,camera].map(d=>new Float32Array(packet.slice(d+4,d+36)));
  return position=>{
    const delta=position.map((v,i)=>v-cam[i]),virtual=delta.map((v,i)=>up[i]*radiusHeight+v),n=Math.hypot(...virtual),dir=virtual.map(v=>v/n);
    const latitude=Math.asin(Math.max(-1,Math.min(1,dir[1])))*180/Math.PI,longitude=Math.atan2(dir[0],dir[2])*180/Math.PI;
    const x=((longitude+180)%360+360)%360/360*width-.5,rawY=(90-latitude)/180*height-.5;
    const point=(f,name)=>{
      const coordinate=pointFieldFrameCoordinate(f,position);
      if(!coordinate)return {name,coordinate:null,projectionAdmitted:false};
      const edge=Math.min(coordinate[0],f[7]-1-coordinate[0],coordinate[1],f[11]-1-coordinate[1]);
      return {name,coordinate,width:f[7],height:f[11],bilinearCell:coordinate.map(Math.floor),
        projectionAdmitted:true,inside:edge>=0,edgeDistanceCells:edge,blendCells:f[15],
        ...(name==='actor'?{moatCells:moat}: {})};
    };
    let fineTile=null;
    if(fine){const east=((longitude+180-fineX*5)%360+360)%360,north=90-fineY*5-latitude;
      fineTile={eastDegrees:east,northDegrees:north,insideStrict:east>0&&east<10&&north>0&&north<10,
        edgeDistanceDegrees:Math.min(east,10-east,north,10-north)};}
    return {latitude,longitude,parentGrid:{x,rawY,bilinearCell:[Math.floor(x),Math.floor(rawY)],
      nearestGridLineTexels:[Math.abs(x-Math.round(x)),Math.abs(rawY-Math.round(rawY))]},
      fineTile,actor:point(frames[0],'actor'),camera:point(frames[1],'camera')};
  };
}

/** Exactly one attempt. Existing sample calls are observed, never replayed.
 * The policy wrapper copies the sampler frame and delegates the exact policy.
 */
export function traceTerrainDemand({descriptor,surface,policy,boundaryAt,prepareTile=prepareAdaptivePackedReliefTile,...extra}={}){
  if(typeof surface?.samplePosition!=='function'||surface.referenceOnly!==true||surface.runtimeAdmitted!==false
    ||typeof policy!=='function'||typeof policy.viewKey!=='string'||typeof boundaryAt!=='function'||typeof prepareTile!=='function'
    ||Object.keys(extra).length||!descriptor?.frame||!['latitude','longitude'].every(k=>
      Array.isArray(descriptor[k])&&descriptor[k].length===2&&Array.from(descriptor[k]).every(Number.isFinite)&&descriptor[k][0]<descriptor[k][1]))
    throw TypeError('Explicit reference inputs and exact policy required');
  const owned=structuredClone(descriptor),last=[],largest=[];let calls=0,tileFrame=null,result,error=null;
  const observedPolicy=args=>{if(!tileFrame)tileFrame=structuredClone(args.frame);return policy(args);};
  Object.defineProperty(observedPolicy,'viewKey',{value:policy.viewKey});Object.freeze(observedPolicy);
  const observed={referenceOnly:true,runtimeAdmitted:false,samplePosition(position,frame){
    assert.ok(calls<BUDGET.maxSampleCalls,'Independent diagnostic call cap');calls++;
    const record={call:calls,position:Array.from(position),values:null,
      phaseHint:tileFrame?'after-first-policy-evaluation':'before-first-policy-evaluation'};
    last.push(record);if(last.length>64)last.shift();
    let value;
    try{value=surface.samplePosition(position,frame);}
    catch(error){record.error=String(error?.message??error);throw error;}
    record.values=value&&typeof value==='object'?{...value}:null;
    if(Number.isFinite(value?.field)){
      largest.push(record);largest.sort((a,b)=>Math.abs(b.values.field)-Math.abs(a.values.field)||a.call-b.call);
      if(largest.length>16)largest.pop();
    }
    return value;
  }};
  try{result=prepareTile({...owned,...BUDGET,surface:observed,triangleErrorLimit:observedPolicy});}
  catch(cause){error=cause;}
  if(result)assert.equal(result.totalSampleCalls,calls,'Observed calls must match existing builder');
  const enrich=r=>({...r,boundary:boundaryAt(r.position)});
  const diagnostics=result?.unresolved??[];assert.ok(Array.isArray(diagnostics)&&diagnostics.length<=16);
  const unresolved=diagnostics.map(triangle=>({...structuredClone(triangle),
    worldVertices:tileFrame?triangle.positions.map(p=>{
      const position=tileFrame.anchor.map((v,k)=>v+tileFrame.axes.reduce((sum,a,j)=>sum+a[k]*p[j],0));
      return {position,boundary:boundaryAt(position)};
    }):null}));
  assert.ok(unresolved.length<=16);
  const rounds=result?.rounds??[],lastCompleted=rounds.at(-1)?.totalSampleCalls??0;
  let previous=0;const completedRoundCalls=rounds.map(r=>{const delta=r.totalSampleCalls-previous;previous=r.totalSampleCalls;return delta;});
  const report=freeze({status:error?'fatal-source-or-preparation-error':result.status,reason:error?String(error.message):result.reason,
    attempts:1,tileIndex:9,budget:{...BUDGET},viewKey:policy.viewKey,extent:{latitude:owned.latitude,longitude:owned.longitude},
    totalSampleCalls:calls,rounds,completedRoundCalls,callsAfterLastCompletedRound:calls-lastCompleted,
    phaseScope:'Remainder includes unexposed refinement/partial-training/holdout work; phaseHint is NOT a sampler phase or convergence classification',
    observedTileFrame:tileFrame,lastSamples:last.map(enrich),largestAbsoluteFieldSamples:largest.map(enrich),
    sampleRecordScope:'Largest absolute field values can be radial vertex iterates, not triangle residual maxima',
    unresolved,validation:result?.validation??null,fieldQueriesAdded:0,
    coordinateOnlyEvaluations:last.length+largest.length+unresolved.reduce((sum,t)=>sum+(t.worldVertices?.length??0),0),
    referenceOnly:true,runtimeAdmitted:false,sourceDiscontinuityProven:false,convergenceFailureProven:false,
    seamsAccepted:false,coverageAccepted:false,continuousAccepted:false,firstRootAccepted:false,gpuCertified:false,fpsAccepted:false,
    scope:'One unchanged-cap tile9 CPU diagnostic; positions/components/support proximity only, no safety/coverage/continuity certificate'});
  if(error){const fatal=new Error('Tile9 diagnostic fatal: '+error.message,{cause:error});fatal.report=report;throw fatal;}
  return {report,result};
}

export function runPartitionedTerrainDemand(){
  const input=loadTerrainDemandFixture(),surface=createPackedReliefSurface(input.packet),policy=createTerrainViewError(input.view);
  const {report,result}=traceTerrainDemand({descriptor:input.descriptor,surface,policy,
    boundaryAt:terrainDemandBoundaryObserver(input.packet,input.descriptor.frame)});
  assert.deepEqual(result.rounds,input.receiptRow.rounds,'Diagnostic must retain original completed-round work');
  assert.equal(result.totalSampleCalls,input.receiptRow.sampleCalls);assert.equal(result.status,input.receiptRow.status);assert.equal(result.reason,input.receiptRow.reason);
  return {result,report:freeze({...report,receiptSHA256:input.receiptSHA256,...input.provenance,
    originalTile:input.receiptRow,originalCompletedRoundCalls:[1107,1542,3410,5593],originalUnattributedCalls:3973})};
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  let report;try{report=runPartitionedTerrainDemand().report;}
  catch(error){report=error.report;if(!report)throw error;process.exitCode=1;}
  if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(report,null,2),{flag:'wx'});
  console.log(JSON.stringify({status:report.status,reason:report.reason,calls:report.totalSampleCalls,
    completedRoundCalls:report.completedRoundCalls,remainder:report.callsAfterLastCompletedRound,
    unresolved:report.unresolved.length,lastSamples:report.lastSamples.length,coordinateOnlyEvaluations:report.coordinateOnlyEvaluations}));
}
