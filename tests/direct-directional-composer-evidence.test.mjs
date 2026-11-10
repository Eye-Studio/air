import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyDirectionalEvidence} from '../tools/pack-direct-directional-evidence.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/direct-directional-composition-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'2be187f8cbedb46c0d22e410c7e39b92c8c701a9c4d84014b75addd601a3379f');
const blobs=unzipSync(archive),index=JSON.parse(new TextDecoder().decode(blobs['index.json']));
const read=async key=>{
  const pin=index.entries[key];assert.ok(pin,key);const bytes=Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};

test('directional composition retains 16 exact frames, 21 solar cases and 19 omission/invalid controls',async()=>{
  const result=await verifyDirectionalEvidence(read);
  assert.equal(result.full.fullFrameOutputs,16);assert.equal(result.full.negativeControls,13);
  assert.deepEqual(result.directional,{exactCases:21,negativeCases:6,bodyWitnessChannels:14});
  assert.equal(result.promotionAccepted,false);
});

test('current clear factory exactly emits the executed full-frame and controlled Sun modules',async()=>{
  const h=await loadRayTransport('direct'),params=JSON.parse(await read('frame/probe/direct-params.json'));
  const create=p=>h.window.EngineDirectQueryComposer.composeClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,p));
  const graph=create(params);
  for(const stage of graph.manifest.stageCatalog)
    assert.equal(graph.files[stage.file],(await read('frame/probe/candidate-'+stage.id+'.wgsl')).toString());
  const micro=create({maxSpheres:32,worldGeometry:true,globalRelief:false,orbitalGeometry:false,
    primaryWater:false,lineLighting:false,cloudTransport:false,pruneStageFunctions:true,proPrimarySkyMiss:true});
  for(const id of ['directSunShadowPrepare','directSunShadowBody','directSunShadowCharacter','directSolarVisibility']){
    const stage=micro.manifest.stageCatalog.find(s=>s.id===id);
    assert.equal(micro.files[stage.file],(await read(`sun/probe/${id}.wgsl`)).toString());
  }
});

test('reauthenticated missing Sun-body completion cannot forge successful protocol evidence',async()=>{
  const key='frame/probe/negative-directSunShadowBody-scratch.bin',bytes=Buffer.from(await read(key));
  for(let i=0;i<256*192;i++){bytes.writeUInt32LE(0,i*464+32);bytes.writeUInt32LE(0,i*464+28);}
  const report=JSON.parse(await read('frame/probe/report.json'));
  report.pins['negative-directSunShadowBody-scratch.bin']={bytes:bytes.length,sha256:sha(bytes)};
  await assert.rejects(verifyDirectionalEvidence(name=>name===key?bytes:name==='frame/probe/report.json'
    ?Buffer.from(JSON.stringify(report)):read(name)),/AssertionError/);
});

test('a forged controlled solar value is rejected independently of reported maxError',async()=>{
  const key='sun/probe/mode-0-candidate.bin',bytes=Buffer.from(await read(key));
  bytes.writeFloatLE(bytes.readFloatLE(12)+.125,12);
  await assert.rejects(verifyDirectionalEvidence(name=>name===key?bytes:read(name)),/AssertionError/);
});
