import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyQueryDepthEvidence} from '../tools/pack-query-depth-evidence.mjs';
import {summarizeDirectShadowFrameTiming} from '../tools/helpers/direct-shadow-frame-timing.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/direct-query-initialization-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'a7a1f6e5e1d5c004886ec0627d20aa31bf06597e7eca5032290aeb2482b5b24b');
const blobs=unzipSync(archive),index=JSON.parse(new TextDecoder().decode(blobs['index.json']));
const read=async key=>{
  const pin=index.entries[key];assert.ok(pin,key);const bytes=Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};

test('reset-free actual Direct remains exact, including 68 clear-only lanes retaining poisoned ray fields',async()=>{
  const result=await verifyQueryDepthEvidence(read);
  assert.equal(result.records,56);assert.equal(result.promotionAccepted,false);
  assert.equal(result.line.exactCases,26);assert.equal(result.line.negativeCases,6);
  assert.deepEqual(result.line.cases.filter(c=>c.name.startsWith('near-line-')).map(c=>c.clearPoisonWitnesses),[0,68,0]);
  const report=JSON.parse(await read('probe/report.json'));
  const cost=summarizeDirectShadowFrameTiming(report.records.filter(r=>[0,2,3,-1].includes(r.mode)));
  assert.equal(cost.accepted,false);assert.deepEqual(cost.modes.map(m=>m.accepted),[false,true,false,false]);
});

test('current shared optimization emits every actual full-owner and local-reference candidate module',async()=>{
  const h=await loadRayTransport('direct'),api=h.window.EngineDirectQueryComposer;
  const create=p=>api.optimizeClearQueryInitialization(api.composeClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,p)));
  const graph=create(JSON.parse(await read('probe/direct-params.json')));
  for(const stage of graph.manifest.stageCatalog)
    assert.equal(graph.files[stage.file],(await read('probe/candidate-'+stage.id+'.wgsl')).toString());
  const micro=create({maxSpheres:32,worldGeometry:true,globalRelief:false,orbitalGeometry:false,primaryWater:false,
    lineLighting:true,cloudTransport:false,pruneStageFunctions:true,proPrimarySkyMiss:true});
  for(const stage of micro.manifest.stageCatalog.filter(s=>s.id.startsWith('directShadow')||s.id==='directLighting'))
    assert.equal(micro.files[stage.file],(await read('line/probe/'+stage.id+'.wgsl')).toString());
});

test('forged poison count cannot substitute for the actual preserved NaN words',async()=>{
  const report=JSON.parse(await read('line/probe/report.json'));
  report.records.find(r=>r.name==='near-line-boundary').clearPoisonWitnesses=0;
  await assert.rejects(verifyQueryDepthEvidence(key=>key==='line/probe/report.json'?Buffer.from(JSON.stringify(report)):read(key)),/AssertionError/);
});

test('reauthenticated restored reset is not accepted as executed reset-free source',async()=>{
  const name='candidate-directShadowPrepare.wgsl',key='probe/'+name;
  const reset='  for (var i = 0u; i < 5u; i++) { directLocalStoreSample(recordIndex, i, DirectShadowSample()); }';
  const bytes=Buffer.from((await read(key)).toString().replace('  directStageRecords[recordIndex].skyExpected = 0u;',
    '  directStageRecords[recordIndex].skyExpected = 0u;\n'+reset));
  const report=JSON.parse(await read('probe/report.json'));report.pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifyQueryDepthEvidence(n=>n===key?bytes:n==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(n)),/AssertionError/);
});
