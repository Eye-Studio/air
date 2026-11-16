import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {preparePartitionedTerrain as prepare} from '../tools/partitioned-terrain-preparation-probe.mjs';

function input(){return {descriptor:{latitude:[.01,.02],longitude:[.01,.02],frame:{cameraPosition:[0,0,6371005],
  bodyCenter:[0,0,0],bodyRadius:6371000,cameraHeight:5}},view:{cameraPosition:[0,0,6371005],forward:[0,0,-1],
  right:[1,0,0],up:[0,1,0],width:512,height:320,fov:60,pixels:.25,minimumMeters:.05,maximumMeters:1},
  surface:{referenceOnly:true,runtimeAdmitted:false,samplePosition:()=>({field:0})}};}
const failure=(a,calls)=>({status:'budget-exhausted',reason:'sample-calls',tile:null,rounds:[],totalSampleCalls:calls,
  referenceOnly:true,runtimeAdmitted:false,gpuCertified:false,errorPolicyKey:a.triangleErrorLimit.viewKey});
function success(a,calls){return {...failure(a,calls),status:'sampled-local-target-met',reason:null,
  tile:{mesh:{indices:new Uint16Array(384)},metadata:{triangleCount:128,referenceOnly:true,runtimeAdmitted:false,
    interiorErrorCertified:false},frame:{}},validation:{samples:384,aboveTarget:0}};}
const sample=a=>a.surface.samplePosition([0,0,6371000],a.frame);

test('cheap successes redistribute source calls once, never triangle reservations',()=>{
  let index=0,total=0;const seen=[];
  const result=prepare({...input(),callAllocation:'remaining-equal',prepareTile:a=>{
    const i=index++,cap=Math.floor((250000-total)/(16-i));assert.equal(a.maxSampleCalls,cap);seen.push(cap);
    assert.equal(a.maxTriangles,2048);assert.equal(a.maxRounds,8);assert.equal(a.initialSegments,8);
    const count=i===9?cap:1;for(let k=0;k<count;k++)sample(a);total+=count;
    return i===9?failure(a,count):success(a,count);
  }});
  assert.equal(index,16);assert.ok(seen[9]>15625);assert.equal(result.report.totalSampleCalls,total);
  assert.equal(result.report.preparedTiles,15);assert.deepEqual(result.report.missing.map(x=>x.index),[9]);
  assert.equal(result.report.totalTriangleAllowanceCharged,32768);assert.equal(result.report.failedTriangleAllowanceCharged,2048);
  assert.equal(result.report.outputTriangles,15*128);assert.equal(result.report.totalRoundAllowance,128);
  assert.equal(result.report.perTileBudget.maxSampleCalls,null);
  assert.deepEqual(result.report.rows.map(r=>r.sampleCallAllowance),seen);
  assert.equal(result.report.callAllocation,'remaining-equal');
  assert.ok(Object.isFrozen(result.report.rows));
  for(const k of ['coverageAccepted','seamsAccepted','continuousAccepted','runtimeAdmitted','gpuCertified','fpsAccepted'])assert.equal(result.report[k],false);
});

test('sixteen exhausted failures consume exactly the global cap including all failed work',()=>{
  let actual=0,attempts=0;
  const args=input();args.surface.samplePosition=()=>{actual++;return {field:0};};
  const {report}=prepare({...args,callAllocation:'remaining-equal',prepareTile:a=>{
    attempts++;for(let k=0;k<a.maxSampleCalls;k++)sample(a);
    return {...failure(a,a.maxSampleCalls),rounds:Array.from({length:8},(_,round)=>({round,triangleCount:2048,badTriangles:1}))};
  }});
  assert.equal(actual,250000);assert.equal(report.totalSampleCalls,250000);assert.equal(attempts,16);
  assert.equal(report.totalTriangleAllowanceCharged,32768);assert.equal(report.totalRounds,128);
  assert.equal(report.totalRoundTriangleVisits,128*2048);assert.equal(report.outputTriangles,0);
});

test('zero-call failures leave capacity available for the final single attempt',()=>{
  let index=0,actual=0;const args=input();args.surface.samplePosition=()=>{actual++;return {field:0};};
  const {report}=prepare({...args,callAllocation:'remaining-equal',prepareTile:a=>{
    const i=index++,count=i===15?a.maxSampleCalls:0;
    assert.equal(a.maxSampleCalls,Math.floor(250000/(16-i)));
    for(let k=0;k<count;k++)sample(a);return failure(a,count);
  }});
  assert.equal(index,16);assert.equal(actual,250000);assert.equal(report.rows[15].sampleCallAllowance,250000);
  assert.equal(report.totalSampleCalls,250000);assert.equal(report.totalTriangleAllowanceCharged,32768);
  assert.equal(report.failedTriangleAllowanceCharged,32768);assert.equal(report.missing.length,16);
});

test('independent cap, dishonest counters and fatal source errors cannot become partial acceptance',()=>{
  assert.throws(()=>prepare({...input(),callAllocation:'remaining-equal',prepareTile:a=>{
    for(let i=0;i<=a.maxSampleCalls;i++)sample(a);return failure(a,0);
  }}),/budget exceeded/);
  assert.throws(()=>prepare({...input(),callAllocation:'remaining-equal',prepareTile:a=>{sample(a);return failure(a,0);}}),/counters/);
  let attempts=0,calls=0;const args=input();args.surface.samplePosition=()=>{calls++;throw Error('source broke');};
  assert.throws(()=>prepare({...args,callAllocation:'remaining-equal',prepareTile:a=>{attempts++;sample(a);return failure(a,1);}}),/source broke/);
  assert.equal(attempts,1);assert.equal(calls,1);
});

test('default and explicit historical fixed allocation have identical serialized reports',()=>{
  const run=extra=>prepare({...input(),...extra,prepareTile:a=>{sample(a);return failure(a,1);}}).report;
  const implicit=run({}),explicit=run({callAllocation:'fixed-equal'});
  assert.equal(JSON.stringify(implicit),JSON.stringify(explicit));
  assert.equal(implicit.allocation,'Fixed equal shares, no transfer/retry; failed attempts charged full triangle allowance');
  assert.equal(implicit.perTileBudget.maxSampleCalls,15625);assert.ok(!Object.hasOwn(implicit,'callAllocation'));
  assert.ok(implicit.rows.every(r=>!Object.hasOwn(r,'sampleCallAllowance')));
});

test('only named allocation policies are admitted and wrapper stays thin and opt-in',()=>{
  for(const value of [null,false,'pooled','remaining',{},1])assert.throws(()=>prepare({...input(),callAllocation:value}),/allocation/);
  const source=readFileSync(new URL('../tools/pooled-terrain-preparation-probe.mjs',import.meta.url),'utf8');
  assert.match(source,/callAllocation:'remaining-equal'/);assert.match(source,/loadPartitionedTerrainFixture\(\)/);
  assert.doesNotMatch(source,/preparePartitionedTerrainProbe\(|prepareFarTerrainProbe|requestAdapter|spawn|fetch\(/);
});
