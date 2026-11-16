import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadPartitionedTerrainFixture,preparePartitionedTerrain} from '../tools/partitioned-terrain-preparation-probe.mjs';
import {createTerrainViewError} from '../engine/world/terrain-view-error.mjs';
import {describeAdaptiveReliefRhiPatch} from '../tools/helpers/adaptive-relief-rhi-patch.mjs';

const frame={cameraPosition:[0,0,6371005],bodyCenter:[0,0,0],bodyRadius:6371000,cameraHeight:5};
function input(){return {descriptor:{frame:structuredClone(frame),latitude:[.01,.02],longitude:[.01,.02]},
  view:{cameraPosition:[0,0,6371005],forward:[0,0,-1],right:[1,0,0],up:[0,1,0],width:512,height:320,
    fov:60,pixels:.25,minimumMeters:.05,maximumMeters:1},
  surface:{referenceOnly:true,runtimeAdmitted:false,samplePosition(p){return {field:Math.hypot(...p)-6371000};}}};}
function failed(args,calls=0){return {status:'budget-exhausted',reason:'sample-calls',rounds:[],tile:null,validation:null,
  totalSampleCalls:calls,referenceOnly:true,runtimeAdmitted:false,gpuCertified:false,errorPolicyKey:args.triangleErrorLimit.viewKey};}

test('same authenticated 10km source/frame is extracted without preparing the old giant tile',()=>{
  const fixture=loadPartitionedTerrainFixture(),p=fixture.provenance;
  const archive=readFileSync(new URL('../docs/evidence/adaptive-terrain-full-rhi-20261115.zip',import.meta.url));
  const sha=b=>createHash('sha256').update(b).digest('hex');assert.equal(sha(archive),p.archiveSHA256);
  const files=unzipSync(archive),json=n=>JSON.parse(Buffer.from(files['probe/'+n]));
  const settings=json('input-settings.json'),v=settings.view,u=new Float32Array(124),xyz=a=>[a.x,a.y,a.z];
  u.set(xyz(v.camPos),4);u.set(xyz(v.bodyCenter),56);u[59]=v.cameraHeight;u[89]=settings.frame.gravityBodyRadius??json('fixture.json').radius;
  assert.equal(p.preparationFrameSHA256,sha(new Uint8Array(u.buffer)));
  assert.equal(p.packetSHA256,sha(files['probe/global-relief.bin']));
  assert.equal(p.packetSHA256,'af4ac1fa0a4b1e079281edb9604ec38c427f7aabe0aadcd84480b8ed0a1f3b67');
  assert.equal(p.sourceVersion,4);
  const original=describeAdaptiveReliefRhiPatch({frame:u,metadata:json('fixture.json'),scene:{relief:fixture.packet}});
  assert.equal(p.authoredExtent.centerLatitude,(original.latitude[0]+original.latitude[1])/2);
  assert.deepEqual(p.preparationFrame,original.frame);
  const r=fixture.descriptor.frame.bodyRadius,rad=Math.PI/180,e=p.authoredExtent;
  assert.ok(Math.abs((e.latitude[1]-e.latitude[0])*rad*r-10000)<1e-6);
  assert.ok(Math.abs((e.longitude[1]-e.longitude[0])*rad*r*Math.cos(e.centerLatitude*rad)-10000)<1e-6);
  assert.equal(createTerrainViewError(fixture.view).viewKey.startsWith('terrain-view-error-'),true);
});

test('one deterministic 4x4 partition shares global caps across failed work without recycling',()=>{
  const args=input(),seen=[];let calls=0;
  args.surface.samplePosition=()=>{calls++;return {field:0};};
  args.prepareTile=a=>{
    seen.push(a);for(let i=0;i<a.maxSampleCalls;i++)a.surface.samplePosition([0,0,6371000],a.frame);
    return {...failed(a,a.maxSampleCalls),rounds:[{round:0,triangleCount:128,badTriangles:1,totalSampleCalls:a.maxSampleCalls}]};
  };
  const {report,tiles}=preparePartitionedTerrain(args);
  assert.equal(seen.length,16);assert.equal(calls,250000);assert.equal(report.totalSampleCalls,250000);
  assert.equal(report.totalTriangleAllowanceCharged,32768);assert.equal(report.failedTriangleAllowanceCharged,32768);
  assert.equal(report.outputTriangles,0);assert.equal(report.totalRounds,16);assert.equal(report.totalRoundAllowance,128);
  assert.equal(report.missing.length,16);assert.equal(tiles.length,0);
  const key=createTerrainViewError(args.view).viewKey;assert.equal(report.viewKey,key);
  for(let i=0;i<16;i++){
    assert.equal(seen[i].maxRounds,8);assert.equal(seen[i].maxTriangles,2048);assert.equal(seen[i].maxSampleCalls,15625);
    assert.equal(seen[i].initialSegments,8);assert.equal(seen[i].triangleErrorLimit.viewKey,key);
    assert.equal(report.rows[i].column,i%4);assert.equal(report.rows[i].row,Math.floor(i/4));
    if(i%4)assert.equal(seen[i-1].longitude[1],seen[i].longitude[0]);
    if(i>=4)assert.equal(seen[i-4].latitude[0],seen[i].latitude[1]);
  }
});

test('existing builder prepares synthetic reference-only tiles and preserves validation/holdouts',()=>{
  const {report,tiles}=preparePartitionedTerrain(input());
  assert.equal(report.preparedTiles,16);assert.equal(report.missing.length,0);assert.equal(tiles.length,16);
  assert.equal(report.status,'prepared-reference-only');assert.equal(report.outputTriangles,16*128);
  assert.equal(report.completedHoldoutSamples,report.outputTriangles*3);
  assert.ok(report.totalSampleCalls<=250000);assert.ok(report.totalRounds<=128);
  for(const row of report.rows){assert.equal(row.completedRounds,1);assert.equal(row.validation.aboveTarget,0);}
  for(const name of ['runtimeAdmitted','seamsAccepted','coverageAccepted','continuousAccepted','firstRootAccepted','gpuCertified','fpsAccepted','ordinaryAccepted'])
    assert.equal(report[name],false);
});

test('partial successes retain explicit missing tiles and charge failed allowances',()=>{
  const args=input();let count=0;
  // Use the real builder for successful attempts; only inject one explicit bounded failure.
  const real=preparePartitionedTerrain(input()).tiles[0];
  args.prepareTile=a=>{
    count++;if(count===1){a.surface.samplePosition([0,0,6371000],a.frame);return failed(a,1);}
    return {status:'sampled-local-target-met',reason:null,rounds:[],tile:real.tile,validation:real.validation,
      totalSampleCalls:0,referenceOnly:true,runtimeAdmitted:false,gpuCertified:false,errorPolicyKey:a.triangleErrorLimit.viewKey};
  };
  const {report,tiles}=preparePartitionedTerrain(args);assert.equal(tiles.length,15);assert.equal(report.missing.length,1);
  assert.equal(report.status,'partial-reference-only');assert.equal(report.totalSampleCalls,1);
  assert.equal(report.failedTriangleAllowanceCharged,2048);assert.equal(report.totalTriangleAllowanceCharged,32768);
});

test('malformed configuration and unexpected source errors fail loudly, not as partial acceptance',()=>{
  for(const change of [{maxSampleCalls:4000000},{columns:8},{prepareTile:null},{view:{...input().view,pixels:.5}},
    {descriptor:{...input().descriptor,latitude:[0,NaN]}},{descriptor:{...input().descriptor,longitude:[170,-170]}},
    {descriptor:{...input().descriptor,frame:{...frame,bodyRadius:0}}},
    {view:{...input().view,forward:[0,,1]}},{surface:{referenceOnly:false}}])
    assert.throws(()=>preparePartitionedTerrain({...input(),...change}));
  assert.throws(()=>preparePartitionedTerrain({...input(),prepareTile(){throw Error('unexpected source failure');}}),/unexpected source failure/);
  assert.throws(()=>preparePartitionedTerrain({...input(),prepareTile:a=>failed(a,1)}),/counters/);
});

test('view/frame/extent reports are immutable snapshots despite callback mutation',()=>{
  const args=input(),view=structuredClone(args.view),extent=structuredClone(args.descriptor);let first=true;
  args.prepareTile=a=>{if(first){first=false;args.view.cameraPosition[0]=1;args.descriptor.latitude[0]=-80;args.descriptor.frame.bodyRadius=1;}return failed(a);};
  const {report}=preparePartitionedTerrain(args);assert.deepEqual(report.view,view);assert.deepEqual(report.extent.latitude,extent.latitude);
  assert.equal(report.viewKey,createTerrainViewError(view).viewKey);
  assert.ok(Object.isFrozen(report)&&Object.isFrozen(report.view.cameraPosition)&&Object.isFrozen(report.rows));
  assert.throws(()=>{report.view.cameraPosition[0]=100;});
  const source=readFileSync(new URL('../tools/partitioned-terrain-preparation-probe.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/import.*far-terrain-preparation-probe|prepareFarTerrainProbe|requestAdapter|requestDevice|spawn|fetch\(/);
});
