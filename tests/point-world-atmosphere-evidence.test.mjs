import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {deriveSceneAbi} from '../native/tools/scene-abi.mjs';

const root=new URL('../docs/evidence/point-world-atmosphere-20261109/',import.meta.url);
const read=name=>readFile(new URL(name,root)),sha=b=>createHash('sha256').update(b).digest('hex');
const reportBytes=await read('report.json');
assert.equal(sha(reportBytes),'74275b423f4853e70d20f6dd5564b6ccb305377171b9403a8d26ef117f7d0c77');
const report=JSON.parse(reportBytes);

test('historical time-tick point atmosphere authenticates world functions and immutable receipts; not serial GPU requalification',async()=>{
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
 assert.equal(report.resourcesAfterDispose,0);assert.equal(report.cases.length,11);
 for(const flag of ['ordinaryAccepted','qualityAccepted','performanceAccepted','nativeAccepted'])assert.equal(report[flag],false);
 for(const [name,pin]of Object.entries(report.pins)){
  assert.match(name,/^[a-zA-Z0-9_.-]+$/);const data=await read(name);
  assert.equal(data.length,pin.bytes,name);assert.equal(sha(data),pin.sha256,name);
 }
 const h=await loadRayTransport('glass'),canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{...report.params,renderSampleTick:false});
 assert.equal((await read('canonical-indirect.wgsl')).toString(),canonical);
 const code=(await read('executed.wgsl')).toString(),selector=h.window.EngineWgslModuleSelector;
 for(const name of ['integrateAtmosphereSegmentAt','integrateAtmosphere','heightAboveGravityBody',
  'intersectGravityBodyShellRange','intersectGravityBody'])
  assert.equal(selector.functionRange(code,name).text,selector.functionRange(canonical,name).text,name);
 const naga=JSON.parse(await read('naga.json'));
 assert.equal(naga.sourceSha256,sha(Buffer.from(code)));assert.equal(naga.exitCode,0);
 assert.equal(naga.stderr,'');assert.equal(naga.gpuExecution,false);
});

test('camera-relative packet preserves actual F64 world altitude before F32 conversion',async()=>{
 const {ray}=await loadRayTransport('glass');
 const members=deriveSceneAbi(ray.createRayHeaderWGSL(1,true)).structs.FrameUniforms.members;
 const word=name=>members.find(m=>m.name===name).offsetBytes/4;
 assert.equal(word('bodyCenterRadius'),56);assert.equal(word('characterParams'),88);
 const radius=6371000;
 for(const [i,c]of report.cases.entries()){
  const u=await read(`case${i}-uniform.bin`),p=await read(`case${i}-probe.bin`);
  assert.equal(u.length,512);assert.equal(p.length,48);
  assert.equal(u.readFloatLE(59*4),Math.fround(Math.hypot(c.camera[0],radius+c.camera[1],c.camera[2])-radius));
  assert.equal(u.readFloatLE(89*4),radius);
  for(const [j,v]of [-c.camera[0],-radius-c.camera[1],-c.camera[2]].entries())assert.equal(u.readFloatLE((56+j)*4),Math.fround(v));
  for(const [j,v]of [-c.camera[0],c.height-c.camera[1],-c.camera[2]].entries())assert.equal(p.readFloatLE(j*4),Math.fround(v));
  for(const j of [4,5,6])assert.equal(u.readFloatLE(j*4),0);
  assert.equal(u.readFloatLE(46*4),c.enabled?1:0);assert.equal(p.readUInt32LE(32),i);
 }
});

test('readback independently proves selected cross-view agreement and nonvacuous old-camera controls',async()=>{
 const data=await read('results.bin');assert.equal(data.length,report.cases.length*32);
 const rows=report.cases.map((_,i)=>Array.from({length:8},(_,c)=>data.readFloatLE(i*32+c*4)));
 assert.ok(rows.flat().every(Number.isFinite));assert.deepEqual(JSON.parse(JSON.stringify(rows)),report.outputs);
 let witnesses=0,maxDelta=0;
 for(let b=0;b<9;b+=3){
  assert.ok(rows[b].slice(0,3).some(v=>v>1e-5));
  for(let v=0;v<3;v++){
   for(let c=0;c<4;c++){
    const delta=Math.abs(rows[b+v][c]-rows[b][c]);maxDelta=Math.max(maxDelta,delta);
    assert.ok(delta<=2e-5+1e-3*Math.abs(rows[b][c]));
    if(v===0)assert.equal(rows[b][c],rows[b][c+4]);
   }
   if(v&&rows[b+v].slice(0,3).some((x,c)=>Math.abs(x-rows[b+v][c+4])>1e-4))witnesses++;
  }
 }
 assert.equal(witnesses,6);assert.equal(report.legacyWitnesses,witnesses);
 assert.ok(maxDelta<3.3e-7);for(const row of rows.slice(9))assert.ok(row.every(v=>v===0));
});

test('existing aerial field accepts both orbital capability declarations without widening its source guard',async()=>{
 const h=await loadRayTransport('direct'),params={maxSpheres:1,worldGeometry:true,
  primaryWater:false,cloudTransport:false,primarySkyDeferred:false,pruneStageFunctions:false};
 const yes=h.manifest.buildRayPassWGSL(h.ray,'atmosphere',{...params,orbitalGeometry:true});
 const no=h.manifest.buildRayPassWGSL(h.ray,'atmosphere',{...params,orbitalGeometry:false});
 assert.equal(yes,no,'Aerial atmosphere has no scene-geometry chunk');
 assert.deepEqual(h.window.EngineAerialField.build(no),h.window.EngineAerialField.build(yes));
});
