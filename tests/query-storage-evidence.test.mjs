import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyQueryStorageEvidence} from '../tools/pack-query-storage-evidence.mjs';
import {summarizeDirectShadowFrameTiming} from '../tools/helpers/direct-shadow-frame-timing.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/direct-query-storage-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'26984190bb67ca190bf07cf47f37c188aca213b2aa47994296b83466cd6da50b');
const blobs=unzipSync(archive),index=JSON.parse(new TextDecoder().decode(blobs['index.json']));
const read=async key=>{
  const pin=index.entries[key];assert.ok(pin,key);const bytes=Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};

test('three actual GPU runs retain full, sky/small-body and solar behavior without bulk query resets',async()=>{
  const result=await verifyQueryStorageEvidence(read);
  assert.equal(result.promotionAccepted,false);assert.equal(result.full.records,56);
  assert.deepEqual(result.sun,{exactCases:21,negativeCases:6,disabledPoisonWords:7280,bodyWitness:14});
  assert.deepEqual(result.sky,{cases:15,negativeControls:6,maxUlp:0});
  assert.equal(result.full.inheritedLocalEvidenceSha256,'a7a1f6e5e1d5c004886ec0627d20aa31bf06597e7eca5032290aeb2482b5b24b');
  const report=JSON.parse(await read('frame/probe/report.json'));
  const cost=summarizeDirectShadowFrameTiming(report.records.filter(r=>[0,2,3,-1].includes(r.mode)));
  assert.equal(cost.accepted,false);assert.deepEqual(cost.modes.map(m=>m.accepted),[true,true,false,false]);
});

test('current runtime factory emits the executed full graph and independent Sun kernels',async()=>{
  const h=await loadRayTransport('direct'),api=h.window.EngineDirectQueryComposer;
  const graph=api.composeOptimizedClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,JSON.parse(await read('frame/probe/direct-params.json'))));
  for(const stage of graph.manifest.stageCatalog)
    assert.equal(graph.files[stage.file],(await read('frame/probe/candidate-'+stage.id+'.wgsl')).toString());
  const sun=api.composeOptimizedClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,{
    maxSpheres:32,worldGeometry:true,globalRelief:false,orbitalGeometry:false,primaryWater:false,
    lineLighting:false,cloudTransport:false,pruneStageFunctions:true,proPrimarySkyMiss:true}));
  for(const id of ['directSunShadowPrepare','directSunShadowBody','directSunShadowCharacter','directSolarVisibility']){
    const stage=sun.manifest.stageCatalog.find(s=>s.id===id);
    assert.equal(sun.files[stage.file],(await read('sun/probe/'+id+'.wgsl')).toString());
  }
});

test('claimed untouched Sun query fields must contain the actual poison bits',async()=>{
  const key='sun/probe/sun-disabled-candidate.bin',bytes=Buffer.from(await read(key));bytes.writeUInt32LE(0,48);
  await assert.rejects(verifyQueryStorageEvidence(name=>name===key?bytes:read(name)),/AssertionError/);
});

test('reauthenticated removal of the required sky clear is not covered by this optimization proof',async()=>{
  const name='assembled-direct-sky-sun-prepare.wgsl',key='sky/probe/'+name;
  const before=(await read(key)).toString(),after=before.replace('for (var i = 0u; i < 13u; i++) { directStageRecords[recordIndex].skyQueries[i] = DirectSkyQuery(); }','');
  assert.ok(after.length<before.length);const bytes=Buffer.from(after),report=JSON.parse(await read('sky/probe/report.json'));
  report.pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifyQueryStorageEvidence(n=>n===key?bytes:n==='sky/probe/report.json'?Buffer.from(JSON.stringify(report)):read(n)),/AssertionError/);
});
