import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyDirectCostEvidence} from '../tools/pack-direct-cost-evidence.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/direct-directional-cost-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'233f894e265707ede223d748a41a4e33c3b830f3e56299a290b74b917064972b');
const blobs=unzipSync(archive),index=JSON.parse(new TextDecoder().decode(blobs['index.json']));
const read=async key=>{
  const pin=index.entries[key];assert.ok(pin,key);const bytes=Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};

test('interleaved canonical/clear Direct outputs match but every measured mode fails the cost budget',async()=>{
  const result=await verifyDirectCostEvidence(read);
  assert.equal(result.promotionAccepted,false);assert.equal(result.timing.accepted,false);
  assert.ok(result.timing.modes.every(mode=>!mode.accepted));
  assert.equal(result.stageProfiles[0].stages.length,10);assert.equal(result.stageProfiles[1].stages.length,38);
  assert.ok(result.stageProfiles.some(p=>p.stages.some(s=>s.ms===0)));
  assert.ok(result.spread['baseline:0'].maxMs>result.spread['baseline:0'].minMs*5);
});

test('current canonical and composed sources exactly match both executed banks',async()=>{
  const h=await loadRayTransport('direct'),params=JSON.parse(await read('probe/direct-params.json'));
  const base=h.manifest.buildDirectTransportWGSL(h.ray,params);
  for(const [name,graph]of [['baseline',base],['candidate',h.window.EngineDirectQueryComposer.composeClearDirectTransport(base)]])
    for(const stage of graph.manifest.stageCatalog??h.manifest.DIRECT_TRANSPORT_STAGES)
      assert.equal(graph.files[stage.file],(await read(`probe/${name}-${stage.id}.wgsl`)).toString());
});

test('reauthenticated stage timing fabrication must still match raw ticks',async()=>{
  const report=JSON.parse(await read('probe/report.json'));
  report.stageProfiles[1].stages[0].ms+=1;
  await assert.rejects(verifyDirectCostEvidence(key=>key==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(key)),/AssertionError/);
});

test('reauthenticated equal-bank image forgery cannot replace the canonical oracle',async()=>{
  const report=JSON.parse(await read('probe/report.json')),changes=new Map();
  for(const r of report.records.filter(r=>r.mode===0)){
    const name=`mode-${r.mode}-${r.name}-${r.sample}.bin`,bytes=Buffer.from(await read('probe/'+name));
    bytes.writeUInt16LE(0x3c00,0);changes.set('probe/'+name,bytes);
    report.pins[name]={bytes:bytes.length,sha256:sha(bytes)};
  }
  changes.set('probe/report.json',Buffer.from(JSON.stringify(report)));
  await assert.rejects(verifyDirectCostEvidence(key=>changes.get(key)??read(key)),/AssertionError/);
});
