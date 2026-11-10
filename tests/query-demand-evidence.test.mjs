import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyQueryDepthEvidence} from '../tools/pack-query-depth-evidence.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const archive=await readFile(new URL('../docs/evidence/direct-query-demand-20261110/qualification.zip',import.meta.url));
assert.equal(sha(archive),'79950fc97de950620fe032759991e912f29291d4148ac2003532de95a35edc81');
const blobs=unzipSync(archive),index=JSON.parse(new TextDecoder().decode(blobs['index.json']));
const read=async key=>{
  const pin=index.entries[key];assert.ok(pin,key);const bytes=Buffer.from(blobs['blobs/'+pin.sha256]);
  assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);return bytes;
};

test('actual source-demand owner preserves 56 outputs and all line/no-light/threshold colors',async()=>{
  const result=await verifyQueryDepthEvidence(read);
  assert.equal(result.variant,'directional-demand');assert.equal(result.promotionAccepted,false);
  assert.equal(result.records,56);assert.equal(result.line.exactCases,23);assert.equal(result.line.negativeCases,6);
  const off=result.modes.find(m=>m.mode===-1);
  assert.equal(off.baseline.launchedInvocations,1904640);assert.equal(off.candidate.launchedInvocations,1720320);
  const report=JSON.parse(await read('line/probe/report.json'));
  for(const [name,count]of [['no-lights',19],['head-only',22],['line-only',28],['max-eight-lines',46],
    ['head-threshold',19],['head-rounded-threshold',19],['head-above-threshold',22],['fractional-lines',43]])
    assert.equal(report.records.find(r=>r.name===name).dispatches.length,count,name);
});

test('current source and demand policy still generate actual shader bytes and skipped occurrences',async()=>{
  const h=await loadRayTransport('direct'),api=h.window.EngineDirectQueryComposer;
  const graph=api.composeClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,JSON.parse(await read('probe/direct-params.json'))));
  for(const stage of graph.manifest.stageCatalog)
    assert.equal(graph.files[stage.file],(await read('probe/candidate-'+stage.id+'.wgsl')).toString());
  const rules=api.getQueryDemandRules(graph.manifest),mask=api.resolveQueryDispatchMask(rules,{headlampIntensity:0,lineCount:0});
  assert.equal(mask.filter(v=>!v).length,3);
  const micro=api.composeClearDirectTransport(h.manifest.buildDirectTransportWGSL(h.ray,{
    maxSpheres:32,worldGeometry:true,globalRelief:false,orbitalGeometry:false,primaryWater:false,
    lineLighting:true,cloudTransport:false,pruneStageFunctions:true,proPrimarySkyMiss:true}));
  for(const stage of micro.manifest.stageCatalog.filter(s=>s.id.startsWith('directShadow')||s.id==='directLighting'))
    assert.equal(micro.files[stage.file],(await read('line/probe/'+stage.id+'.wgsl')).toString());
});

test('a fabricated mandatory-stage omission cannot be accepted as inactive query demand',async()=>{
  const report=JSON.parse(await read('probe/report.json'));
  report.records.find(r=>r.name==='candidate'&&r.mode===-1).dispatches.splice(0,1);
  await assert.rejects(verifyQueryDepthEvidence(key=>key==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(key)),/AssertionError/);
});

test('a false rounded-threshold dispatch receipt is rejected even with unchanged exact pixels',async()=>{
  const report=JSON.parse(await read('line/probe/report.json'));
  report.records.find(r=>r.name==='head-rounded-threshold').dispatches.push({id:'directShadowBody',stageIndex:6,depth:4});
  await assert.rejects(verifyQueryDepthEvidence(key=>key==='line/probe/report.json'?Buffer.from(JSON.stringify(report)):read(key)),/AssertionError/);
});
