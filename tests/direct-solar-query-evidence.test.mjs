import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySolarEvidence} from '../tools/pack-direct-solar-evidence.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/direct-solar-query-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'b679f628763d595b5793ed5ccebdf3e7ac4f57ae45bedc324bf7c4f9bb68e027');
const blobs=unzipSync(archive),index=JSON.parse(new TextDecoder().decode(blobs['index.json']));
const read=async key=>{
  const pin=index.entries[key];assert.ok(pin,key);
  const bytes=Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};
test('actual full Direct solar evidence preserves16frames and rejects3unfinished schedules',async()=>{
  const result=await verifySolarEvidence(read);
  assert.equal(result.fullFrameOutputs,16);assert.equal(result.negativeControls,3);
  assert.equal(result.observedF16Ulp,0);assert.equal(result.promotionAccepted,false);
});
test('current factory emits the exact executed modules after CPU-only drift guards',async()=>{
  const h=await loadRayTransport('direct'),params=JSON.parse(await read('probe/direct-params.json'));
  const graph=h.window.EngineDirectSolarQueryBuilder.createSolarQueryDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,params));
  for(const stage of graph.manifest.stageCatalog)
    assert.equal(graph.files[stage.file],(await read('probe/candidate-'+stage.id+'.wgsl')).toString());
});
test('reauthenticated false completion cannot turn missing body work into accepted evidence',async()=>{
  const name='negative-directSolarAirBody-scratch.bin';
  const bytes=Buffer.from(await read('probe/'+name));
  for(let i=0;i<64*192;i++)bytes.writeUInt32LE(4,i*48+28);
  const report=JSON.parse(await read('probe/report.json'));
  report.pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  const forged=async key=>key==='probe/'+name?bytes:key==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(key);
  await assert.rejects(verifySolarEvidence(forged),/AssertionError/);
});
