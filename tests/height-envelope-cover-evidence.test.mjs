import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyHeightEnvelopeCover as verify} from '../tools/height-envelope-cover-evidence.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/height-envelope-cover-20261112/',import.meta.url),[]);
const parent=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const field=parent.blob(parent.archive.cases.attribution.files['probe/global-relief.bin']);
const read=name=>e.blob(e.archive.cases.cover.files[name]);

test('actual covers enclose independent CPU rectangles with bounded nodes; exact baseline remains checked',()=>{
  assert.equal(e.manifest.fieldArchiveSha256,parent.manifest.sha256);
  const result=verify(read,{field});assert.deepEqual(result,e.manifest.result);
  assert.equal(result.covered,1022);assert.equal(result.invalid,14);assert.equal(result.maxNodes,6);
  assert.equal(result.timing.exactBatchMs,92.667904);assert.equal(result.timing.coverBatchMs,.196608);
  assert.ok(result.tighterThanGlobal>0&&result.exactCover>0);
  assert.equal(JSON.parse(read('failed/probe/report.json')).passed,false);
});

test('output corruption and fake exact flags reject',()=>{
  for(const [file,offset,value]of [['probe/cover.bin',0,NaN],['probe/cover.bin',8,1],['probe/cover.bin',12,9],['probe/exact.bin',0,NaN]]){
    const bytes=Buffer.from(read(file));bytes.writeFloatLE(value,offset);
    assert.throws(()=>verify(name=>name===file?bytes:read(name),{field}));
  }
});

test('source, inputs, cases, field/packet provenance and cleanup mutations reject',()=>{
  for(const file of ['probe/shader.wgsl','probe/input.bin']){
    const bytes=Buffer.from(read(file));bytes[0]^=1;assert.throws(()=>verify(name=>name===file?bytes:read(name),{field}));
  }
  const mutated=Buffer.from(field);mutated[0]^=1;assert.throws(()=>verify(read,{field:mutated}));
  for(const mutate of [r=>r.packetSha256='bad',r=>r.resourcesDestroyed=0,r=>r.repeats=1,r=>r.errors=['GPU error']]){
    const report=JSON.parse(read('probe/report.json'));mutate(report);
    assert.throws(()=>verify(name=>name==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(name),{field}));
  }
  const cases=JSON.parse(read('probe/cases.json'));cases[0].expected.min=0;
  assert.throws(()=>verify(name=>name==='probe/cases.json'?Buffer.from(JSON.stringify(cases)):read(name),{field}));
});

test('raw timestamp reordering and report-only timing relabeling reject',()=>{
  const bytes=Buffer.from(read('probe/timestamps.bin'));bytes.writeBigUInt64LE(bytes.readBigUInt64LE(0)-1n,8);
  assert.throws(()=>verify(name=>name==='probe/timestamps.bin'?bytes:read(name),{field}));
  const report=JSON.parse(read('probe/report.json'));report.timing.coverBatchMs=0;
  assert.throws(()=>verify(name=>name==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(name),{field}));
});
