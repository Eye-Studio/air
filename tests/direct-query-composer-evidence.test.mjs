import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySolarEvidence} from '../tools/pack-direct-solar-evidence.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/direct-combined-query-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'9d50a2bfd41b097e96d584e38153f9280feb72a536b5a909b67a33ad80582cf5');
const blobs=unzipSync(archive),index=JSON.parse(new TextDecoder().decode(blobs['index.json']));
const read=async key=>{
  const pin=index.entries[key];assert.ok(pin,key);
  const bytes=Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};
test('combined actual full-frame proof preserves16outputs and4negative schedules with one compiled root',async()=>{
  const result=await verifySolarEvidence(read);
  assert.equal(result.fullFrameOutputs,16);assert.equal(result.negativeControls,4);
  assert.equal(result.observedF16Ulp,0);assert.equal(result.promotionAccepted,false);
});
test('current composed graph emits every actually executed module and retains failed coverage controls',async()=>{
  const h=await loadRayTransport('direct'),params=JSON.parse(await read('probe/direct-params.json'));
  const graph=h.window.EngineDirectQueryComposer.composeSkySolarTransport(h.manifest.buildDirectTransportWGSL(h.ray,params));
  for(const stage of graph.manifest.stageCatalog)
    assert.equal(graph.files[stage.file],(await read('probe/candidate-'+stage.id+'.wgsl')).toString());
  for(const i of [0,1]){
    const owner=JSON.parse(await read(`rejected/${i}/owner.json`));
    assert.equal(owner.passed,false);assert.equal(owner.code,1);assert.equal(owner.deadlineExpired,false);
    assert.match((await read(`rejected/${i}/stderr.log`)).toString(),/directSkyResolve must not look complete/);
  }
});
test('reauthenticated omitted sky completion cannot claim a valid surface-only sample',async()=>{
  const key='negative-directSkyResolve-scratch.bin',bytes=Buffer.from(await read('probe/'+key));
  for(let i=0;i<256*192;i++){bytes.writeUInt32LE(0,i*464+32);bytes.writeUInt32LE(2,i*464+24);}
  const report=JSON.parse(await read('probe/report.json'));report.pins[key]={bytes:bytes.length,sha256:sha(bytes)};
  const forged=async name=>name==='probe/'+key?bytes:name==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(name);
  await assert.rejects(verifySolarEvidence(forged),/AssertionError/);
});
