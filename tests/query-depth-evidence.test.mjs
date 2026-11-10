import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyQueryDepthEvidence} from '../tools/pack-query-depth-evidence.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/direct-query-depth-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'01c6bc65db5b619ac18ec9060da443ff54dccb27612199e2134792fcbe47c275');
const blobs=unzipSync(archive),index=JSON.parse(new TextDecoder().decode(blobs['index.json']));
const read=async key=>{
  const pin=index.entries[key];assert.ok(pin,key);const bytes=Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};

test('actual depth-limited owner preserves 56 outputs and line boundary cases with fewer launched invocations',async()=>{
  const result=await verifyQueryDepthEvidence(read);
  assert.equal(result.records,56);assert.equal(result.promotionAccepted,false);
  assert.equal(result.line.exactCases,19);assert.equal(result.line.negativeCases,6);
  for(const mode of result.modes){
    assert.equal(mode.baseline.launchedInvocations,3747840);
    assert.equal(mode.candidate.launchedInvocations,[0,2.5,3,-1].includes(mode.mode)?1904640:3563520);
  }
});

test('current shared sources and policy still generate the executed graph and line kernels',async()=>{
  const h=await loadRayTransport('direct'),api=h.window.EngineDirectQueryComposer;
  const params=JSON.parse(await read('probe/direct-params.json'));
  const graph=api.composeClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,params));
  for(const stage of graph.manifest.stageCatalog)
    assert.equal(graph.files[stage.file],(await read('probe/candidate-'+stage.id+'.wgsl')).toString());
  const micro=api.composeClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,{
    maxSpheres:32,worldGeometry:true,globalRelief:false,orbitalGeometry:false,primaryWater:false,
    lineLighting:true,cloudTransport:false,pruneStageFunctions:true,proPrimarySkyMiss:true}));
  for(const stage of micro.manifest.stageCatalog.filter(s=>s.id.startsWith('directShadow')||s.id==='directLighting'))
    assert.equal(micro.files[stage.file],(await read('line/probe/'+stage.id+'.wgsl')).toString());
  const rules=api.getQueryDispatchRules(graph.manifest),report=JSON.parse(await read('probe/report.json'));
  for(const record of report.records.filter(r=>r.name==='candidate'))
    assert.deepEqual(record.dispatches.slice(0,19).map(d=>d[2]),Array.from(api.resolveQueryDispatchDepths(rules,Math.max(record.mode,0))));
});

test('forged real dispatch depths cannot claim the bounded policy ran',async()=>{
  const report=JSON.parse(await read('probe/report.json'));
  report.records[0].dispatches[0][2]=2;
  await assert.rejects(verifyQueryDepthEvidence(key=>key==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(key)),/AssertionError/);
});

test('a forged line boundary color is rejected independently of reported success',async()=>{
  const key='line/probe/mode-2.5001-candidate.bin',bytes=Buffer.from(await read(key));
  bytes.writeFloatLE(bytes.readFloatLE(0)+.25,0);
  await assert.rejects(verifyQueryDepthEvidence(name=>name===key?bytes:read(name)),/AssertionError/);
});
