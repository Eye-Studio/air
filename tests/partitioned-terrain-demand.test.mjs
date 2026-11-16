import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {loadTerrainDemandFixture,traceTerrainDemand,terrainDemandBoundaryObserver} from '../tools/partitioned-terrain-demand.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';
import {pointFieldFrameCoordinate} from '../engine/terrain/point-height-field.mjs';

const input=loadTerrainDemandFixture(); // Extraction/authentication only; no tile preparation.
const policy=createTerrainViewError(input.view);
const localFrame={anchor:[10,20,30],axes:[[1,0,0],[0,1,0],[0,0,1]]};
const diagnostic=()=>({round:4,observedResidualMeters:.1,errorLimitMeters:.05,
  parameters:[[0,0],[1,0],[0,1]],positions:[[0,0,0],[1,0,0],[0,1,0]]});

test('committed receipt and exact tile9/source/view budgets are authenticated without preparation',()=>{
  const bytes=readFileSync(new URL('../docs/evidence/partitioned-terrain-preparation-20261116.json',import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),input.receiptSHA256);
  assert.deepEqual(input.descriptor.latitude,input.receiptRow.latitude);assert.deepEqual(input.descriptor.longitude,input.receiptRow.longitude);
  assert.equal(input.receiptRow.index,9);assert.equal(input.receiptRow.sampleCalls,15625);
  assert.equal(input.provenance.sourceVersion,4);
  assert.equal(policy.viewKey,JSON.parse(bytes).viewKey);
  assert.deepEqual(input.receiptRow.rounds.map(r=>r.totalSampleCalls),[1107,2649,6059,11652]);
});

test('one changed attempt preserves caps/policy, adds no field calls, and bounds recent/largest/triangle records',()=>{
  let sampleCalls=0,coordinateCalls=0,attempts=0,policyCalls=0;
  const tracked=args=>{policyCalls++;return policy(args);};Object.defineProperty(tracked,'viewKey',{value:policy.viewKey});
  const source={referenceOnly:true,runtimeAdmitted:false,samplePosition(p){sampleCalls++;return {field:p[0],actorWeight:.5};}};
  const {report}=traceTerrainDemand({descriptor:input.descriptor,surface:source,policy:tracked,
    boundaryAt:p=>{coordinateCalls++;return {position:p.slice()};},prepareTile:args=>{
      attempts++;assert.equal(args.maxSampleCalls,15625);assert.equal(args.maxTriangles,2048);
      assert.equal(args.maxRounds,8);assert.equal(args.diagnosticLimit,16);assert.equal(args.initialSegments,8);
      assert.equal(args.triangleErrorLimit.viewKey,policy.viewKey);
      const triangle=[[0,0,0],[1,0,0],[0,1,0]];
      assert.equal(args.triangleErrorLimit({triangle,frame:localFrame}),policy({triangle,frame:localFrame}));
      for(let n=1;n<=200;n++)args.surface.samplePosition([n,0,0],args.frame);
      return {status:'budget-exhausted',reason:'sample-calls',totalSampleCalls:200,
        rounds:[{round:0,totalSampleCalls:100,triangleCount:128}],unresolved:Array.from({length:16},diagnostic),validation:null};
    }});
  assert.equal(attempts,1);assert.equal(policyCalls,1);assert.equal(sampleCalls,200);assert.equal(report.fieldQueriesAdded,0);
  assert.equal(report.lastSamples.length,64);assert.equal(report.lastSamples[0].call,137);assert.equal(report.lastSamples.at(-1).call,200);
  assert.equal(report.largestAbsoluteFieldSamples.length,16);assert.equal(report.largestAbsoluteFieldSamples[0].call,200);
  assert.equal(report.unresolved.length,16);assert.equal(coordinateCalls,128);assert.equal(report.coordinateOnlyEvaluations,128);
  assert.equal(report.callsAfterLastCompletedRound,100);assert.deepEqual(report.completedRoundCalls,[100]);
  assert.deepEqual(report.unresolved[0].worldVertices[0].position,localFrame.anchor);
  assert.match(report.phaseScope,/NOT a sampler phase/);assert.equal(report.convergenceFailureProven,false);
  assert.ok(Object.isFrozen(report)&&Object.isFrozen(report.lastSamples[0].position));
  assert.throws(()=>{report.lastSamples[0].position[0]=0;});
});

test('unexpected source/convergence exceptions remain fatal with observed failure location, never partial success',()=>{
  let calls=0;
  assert.throws(()=>traceTerrainDemand({descriptor:input.descriptor,policy,boundaryAt:()=>({}),
    surface:{referenceOnly:true,runtimeAdmitted:false,samplePosition(){calls++;if(calls===5)throw Error('source failure');return {field:1};}},
    prepareTile:a=>{for(let i=0;i<10;i++)a.surface.samplePosition([i,0,0],a.frame);}}),error=>{
    assert.equal(error.report.status,'fatal-source-or-preparation-error');assert.equal(error.report.totalSampleCalls,5);
    assert.deepEqual(error.report.lastSamples.at(-1).position,[4,0,0]);assert.equal(error.report.lastSamples.at(-1).error,'source failure');
    assert.equal(error.report.runtimeAdmitted,false);assert.equal(error.cause.message,'source failure');return true;
  });
  assert.equal(calls,5);
});

test('coordinate observer reuses exact point transform and does not sample any field',()=>{
  const observe=terrainDemandBoundaryObserver(input.packet,input.descriptor.frame),position=input.descriptor.frame.cameraPosition;
  const record=observe(position),actor=input.packet[15],camera=input.packet[actor+37];
  for(const [name,d]of [['actor',actor],['camera',camera]]){
    const frame=new Float32Array(input.packet.slice(d+4,d+36));
    assert.deepEqual(record[name].coordinate,pointFieldFrameCoordinate(frame,position));
  }
  assert.ok(Number.isFinite(record.latitude)&&Number.isFinite(record.longitude));
  assert.ok(record.parentGrid.nearestGridLineTexels.every(v=>v>=0&&v<=.5));
  assert.doesNotMatch(terrainDemandBoundaryObserver.toString(),/\.samplePosition\(|bilinear\(/);
});

test('malformed configuration and dishonest counters reject; no full-partition runner dependency',()=>{
  const base={descriptor:input.descriptor,policy,boundaryAt:()=>({}),surface:{referenceOnly:true,runtimeAdmitted:false,samplePosition:()=>({field:0})}};
  for(const extra of [{maxSampleCalls:250000},{policy:null},{boundaryAt:null},{descriptor:null},{surface:{referenceOnly:false}}])
    assert.throws(()=>traceTerrainDemand({...base,...extra}));
  assert.throws(()=>traceTerrainDemand({...base,prepareTile:()=>({status:'budget-exhausted',totalSampleCalls:1})}),/Observed calls/);
  const source=readFileSync(new URL('../tools/partitioned-terrain-demand.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/preparePartitionedTerrain\(|preparePartitionedTerrainProbe\(|requestDevice|spawn|fetch\(/);
  assert.ok(source.includes('diagnosticLimit:16'));assert.ok(source.includes('docs/evidence/partitioned-terrain-preparation-20261116.json'));
  assert.ok(!source.includes('../.air-agents/partitioned-terrain-preparation-20261116.json'));
});
