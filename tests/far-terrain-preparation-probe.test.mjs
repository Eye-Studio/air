import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {prepareFarTerrainProbe} from '../tools/far-terrain-preparation-probe.mjs';
import {describeAdaptiveReliefRhiPatch} from '../tools/helpers/adaptive-relief-rhi-patch.mjs';
import {createTerrainProjectedError} from '../engine/world/terrain-projected-error.mjs';

// One shared deterministic regression invocation, never a parameter sweep.
const {report,result,policy,descriptor}=prepareFarTerrainProbe();
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('authenticates the same packet and exact preparation frame as the original frustum probe',()=>{
  const bytes=readFileSync(new URL('../docs/evidence/adaptive-terrain-full-rhi-20261115.zip',import.meta.url));
  assert.equal(sha(bytes),report.archiveSHA256);
  const files=unzipSync(bytes),json=name=>JSON.parse(Buffer.from(files['probe/'+name]));
  const metadata=json('fixture.json'),settings=json('input-settings.json'),v=settings.view,xyz=p=>[p.x,p.y,p.z];
  const packet=Uint8Array.from(files['probe/global-relief.bin']);
  const frame=new Float32Array(124);
  frame.set(xyz(v.camPos),4);frame.set(xyz(v.bodyCenter),56);frame[59]=v.cameraHeight;
  frame[89]=settings.frame.gravityBodyRadius??metadata.radius;
  assert.equal(report.packetSHA256,sha(packet));assert.equal(report.packetBytes,packet.byteLength);
  assert.equal(report.packetSHA256,'af4ac1fa0a4b1e079281edb9604ec38c427f7aabe0aadcd84480b8ed0a1f3b67');
  assert.equal(report.sourceVersion,4);
  assert.equal(report.preparationFrameSHA256,sha(new Uint8Array(frame.buffer)));
  assert.deepEqual(report.preparationFrame,descriptor.frame);
  assert.deepEqual(Buffer.from(descriptor.packet.buffer),Buffer.from(packet));
  const old=describeAdaptiveReliefRhiPatch({frame,metadata,scene:{relief:descriptor.packet}});
  assert.equal(report.authoredExtent.centerLatitude,(old.latitude[0]+old.latitude[1])/2);
  assert.equal(report.authoredExtent.centerLongitude,(old.longitude[0]+old.longitude[1])/2);
});

test('one fixed target-centred 10km rectangle retains all original budgets',()=>{
  const e=report.authoredExtent,rad=Math.PI/180,R=descriptor.frame.bodyRadius;
  assert.equal(e.halfExtentMeters,5000);assert.equal(report.attempts,1);
  assert.ok(Math.abs((e.latitude[1]-e.latitude[0])*rad*R-10000)<1e-6);
  assert.ok(Math.abs((e.longitude[1]-e.longitude[0])*rad*R*Math.cos(e.centerLatitude*rad)-10000)<1e-6);
  assert.deepEqual(descriptor.latitude,e.latitude);assert.deepEqual(descriptor.longitude,e.longitude);
  assert.deepEqual(report.budget,{initialSegments:8,targetErrorMeters:.05,maxTriangles:32768,
    maxSampleCalls:250000,maxRounds:8,maxIterations:12,tolerance:1e-4,maxLocalMeters:65536});
});

test('projected-error policy and owned immutable view key preserve exact authored view',()=>{
  assert.equal(report.view.pixels,.25);assert.equal(report.view.minimumMeters,.05);assert.equal(report.view.maximumMeters,1);
  assert.equal(report.viewKey,policy.viewKey);
  assert.equal(report.viewKey,createTerrainProjectedError(report.view).viewKey);
  assert.ok(Object.isFrozen(report));assert.ok(Object.isFrozen(report.view));assert.ok(Object.isFrozen(report.view.forward));
  assert.ok(Object.isFrozen(report.preparationFrame));assert.ok(Object.isFrozen(report.authoredExtent));
  assert.ok(Object.isFrozen(report.authoredExtent.latitude));assert.ok(Object.isFrozen(policy));
  assert.throws(()=>{report.view.forward[0]=0;},TypeError);
  assert.throws(()=>{report.viewKey='stale';},TypeError);
  assert.throws(()=>{policy.viewKey='stale';},TypeError);
  const changed={...report.view,cameraPosition:report.view.cameraPosition.map((v,k)=>v+(k===0?1:0))};
  assert.notEqual(createTerrainProjectedError(changed).viewKey,report.viewKey);
});

test('retains actual triangle-budget failure without retry, holdout invention or partial acceptance',()=>{
  assert.equal(result.status,'budget-exhausted');assert.equal(result.reason,'triangles');
  assert.equal(report.status,result.status);assert.equal(report.reason,result.reason);
  assert.equal(report.totalSampleCalls,96582);assert.equal(report.totalSampleCalls,result.totalSampleCalls);
  assert.equal(report.rounds.length,5);assert.equal(report.triangleCount,21589);assert.equal(report.vertexCount,10913);
  assert.equal(report.rounds.at(-1).badTriangles,18656);
  assert.equal(report.holdoutSamples,0);assert.equal(report.holdoutCountScope,'not-started');
  assert.equal(report.validation,null);assert.equal(report.tile,null);assert.equal(result.tile,null);
  assert.match(report.topologyCountScope,/last-completed-round/);
  assert.ok(report.totalSampleCalls<report.budget.maxSampleCalls);
  assert.ok(report.triangleCount<report.budget.maxTriangles);
  assert.equal(report.referenceOnly,true);
  for(const flag of ['runtimeAdmitted','coverageAccepted','continuousAccepted','firstRootAccepted',
    'physicsAccepted','fpsAccepted','ordinaryAccepted']) assert.equal(report[flag],false);
  assert.match(report.scope,/not raster coverage/);
});

test('probe has no GPU entrypoint, evidence writes, changed probe stencil or retry loop',()=>{
  const source=readFileSync(new URL('../tools/far-terrain-preparation-probe.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(source,/writeFile|requestAdapter|requestDevice|createCommandEncoder|spawn|dawn|browser|while\s*\(/);
  assert.equal((source.match(/const result=prepareAdaptivePackedReliefTile\(/g)||[]).length,1);
  assert.match(source,/triangleErrorLimit:policy/);
  assert.doesNotMatch(source,/triangleErrorLimit:.*=>|weights\s*=|holdout.*slice\(/);
});

test('composed view policy reduces offscreen work but preserves failed round gate',()=>{
  const candidate=prepareFarTerrainProbe({viewAware:true}).report;
  assert.equal(candidate.packetSHA256,report.packetSHA256);
  assert.deepEqual(candidate.budget,report.budget);
  assert.deepEqual(candidate.authoredExtent,report.authoredExtent);
  assert.equal(candidate.status,'budget-exhausted');assert.equal(candidate.reason,'rounds');
  assert.equal(candidate.totalSampleCalls,33428);
  assert.equal(candidate.triangleCount,2840);assert.equal(candidate.vertexCount,1437);
  assert.equal(candidate.rounds.length,8);assert.equal(candidate.rounds.at(-1).badTriangles,11);
  assert.equal(candidate.tile,null);assert.equal(candidate.validation,null);
  assert.equal(candidate.holdoutSamples,0);assert.equal(candidate.runtimeAdmitted,false);
  assert.equal(candidate.fpsAccepted,false);
});

test('one graded seed remains rejected and unresolved diagnostics cost no source samples',()=>{
  const baseline=prepareFarTerrainProbe({viewAware:true,diagnosticLimit:16}).report;
  assert.equal(baseline.totalSampleCalls,33428);assert.equal(baseline.unresolved.length,11);
  assert.ok(baseline.unresolved.every(t=>t.parameters.every(([u,v])=>u>.48&&u<.5&&v>.5&&v<.51)));
  assert.equal(baseline.unresolved.filter(t=>t.observedResidualMeters>t.errorLimitMeters).length,2);
  const graded=prepareFarTerrainProbe({viewAware:true,gradedSeed:true,diagnosticLimit:16}).report;
  assert.deepEqual(graded.budget,report.budget);
  assert.equal(graded.rounds[0].triangleCount,128);
  assert.equal(graded.status,'budget-exhausted');assert.equal(graded.reason,'rounds');
  assert.equal(graded.totalSampleCalls,49865);assert.equal(graded.triangleCount,4229);
  assert.equal(graded.unresolved.length,2);
  assert.ok(graded.unresolved.every(t=>t.observedResidualMeters>t.errorLimitMeters));
  assert.equal(graded.tile,null);assert.equal(graded.validation,null);
  assert.equal(graded.holdoutSamples,0);assert.equal(graded.fpsAccepted,false);
  assert.notEqual(graded.initialParameterKey,null);
});
