import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyLocalEvidence} from '../tools/pack-direct-local-evidence.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/direct-local-composition-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'b953b510fa8f4beb6239fa94bf24ec901c427f301625ffe82f1f5bef9cbb47ce');
const blobs=unzipSync(archive),index=JSON.parse(new TextDecoder().decode(blobs['index.json']));
const read=async key=>{
  const pin=index.entries[key];assert.ok(pin,key);const bytes=Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};
test('shared local pool retains16whole-frame outputs,33exact RGB cases and all unfinished controls',async()=>{
  const result=await verifyLocalEvidence(read);
  assert.equal(result.full.fullFrameOutputs,16);assert.equal(result.full.negativeControls,9);
  assert.deepEqual(result.local,[{scope:'lit',exactCases:16,negativeCases:6},{scope:'unlit',exactCases:17,negativeCases:5}]);
  assert.equal(result.promotionAccepted,false);
});
test('current factory emits all actual full and local-control modules; earlier failures stay rejected',async()=>{
  const h=await loadRayTransport('direct'),params=JSON.parse(await read('frame/probe/direct-params.json'));
  const create=p=>h.window.EngineDirectQueryComposer.composeSkySolarLocalTransport(h.manifest.buildDirectTransportWGSL(h.ray,p));
  const graph=create(params);
  for(const stage of graph.manifest.stageCatalog)
    assert.equal(graph.files[stage.file],(await read('frame/probe/candidate-'+stage.id+'.wgsl')).toString());
  for(const scope of ['lit','unlit']){
    const micro=create({maxSpheres:32,worldGeometry:true,globalRelief:false,orbitalGeometry:false,
      primaryWater:false,lineLighting:scope==='lit',cloudTransport:false,pruneStageFunctions:true,proPrimarySkyMiss:true});
    for(const stage of micro.manifest.stageCatalog.filter(s=>/Shadow|Lighting$/.test(s.id)&&s.id!=='directSolarLighting'))
      assert.equal(micro.files[stage.file],(await read(`${scope}/probe/${stage.id}.wgsl`)).toString());
  }
  for(const i of [0,1])assert.equal(JSON.parse(await read(`rejected/${i}/owner.json`)).passed,false);
});
test('reauthenticated local completion forgery cannot hide a missing body stage',async()=>{
  const key='frame/probe/negative-directShadowBody-scratch.bin',bytes=Buffer.from(await read(key));
  for(let i=0;i<64*192;i++){bytes.writeUInt32LE(0,i*464+32);bytes.writeUInt32LE(2,i*464+24);}
  const report=JSON.parse(await read('frame/probe/report.json'));
  report.pins['negative-directShadowBody-scratch.bin']={bytes:bytes.length,sha256:sha(bytes)};
  const forged=async name=>name===key?bytes:name==='frame/probe/report.json'?Buffer.from(JSON.stringify(report)):read(name);
  await assert.rejects(verifyLocalEvidence(forged),/AssertionError/);
});
