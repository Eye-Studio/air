import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyHeightEnvelopeQuery} from '../tools/height-envelope-query-evidence.mjs';
import {heightEnvelopeQueryFixture,checkHeightEnvelopeQuery} from '../tools/height-envelope-query-fixture.mjs';
const e=loadRocketEvidence(new URL('../docs/evidence/height-envelope-query-20261112/',import.meta.url),[]);
const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const read=n=>e.blob(e.archive.cases.hierarchy.files[n]),field=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']);

test('actual RTX hierarchy queries preserve exact normal extrema and conservative fallback/subnormal bounds',()=>{
  assert.equal(e.manifest.sha256,'6414e89dc4516679d3dd6d412c472311da0fb606658655838af901f3d0c731ed');
  assert.deepEqual(verifyHeightEnvelopeQuery(read,{field}),e.manifest.result);
  assert.deepEqual(e.manifest.result,{queries:1036,complete:559,fallback:477,invalid:14,subnormal:146,maxVisits:4096,packetBytes:21493312});
  const report=JSON.parse(read('failed/probe/report.json'));assert.equal(report.passed,false);assert.equal(report.resourcesDestroyed,0);
});

test('zeroed results, changed source/atlas/input and cleanup loss reject independently',()=>{
  const actual=Buffer.from(read('probe/actual.bin'));actual.fill(0);
  assert.throws(()=>verifyHeightEnvelopeQuery(n=>n==='probe/actual.bin'?actual:read(n),{field}));
  const shader=read('probe/shader.wgsl').toString().replace('return vec4f(lo,hi,1.0,f32(visits));','return vec4f(0.0);');
  assert.throws(()=>verifyHeightEnvelopeQuery(n=>n==='probe/shader.wgsl'?Buffer.from(shader):read(n),{field}));
  const changed=Buffer.from(field);changed[0]^=1;assert.throws(()=>verifyHeightEnvelopeQuery(read,{field:changed}));
  const input=Buffer.from(read('probe/input.bin'));input[0]^=1;assert.throws(()=>verifyHeightEnvelopeQuery(n=>n==='probe/input.bin'?input:read(n),{field}));
  const report=JSON.parse(read('probe/report.json'));report.resourcesDestroyed=0;
  assert.throws(()=>verifyHeightEnvelopeQuery(n=>n==='probe/report.json'?Buffer.from(JSON.stringify(report)):read(n),{field}));
});

test('matching faulty fallback metadata cannot hide failure to enclose the independent CPU grid',()=>{
  const fixture=heightEnvelopeQueryFixture(field),actual=Buffer.from(read('probe/actual.bin'));
  const index=fixture.cases.findIndex((c,i)=>!c.invalid&&actual.readFloatLE(i*16+8)===0&&c.expected.min<c.expected.max);
  assert.ok(index>=0);const c=fixture.cases[index],mid=Math.fround((c.expected.min+c.expected.max)/2);
  c.global={min:mid,max:mid};actual.writeFloatLE(mid,index*16);actual.writeFloatLE(mid,index*16+4);
  assert.throws(()=>checkHeightEnvelopeQuery(fixture,actual),/independent rectangle oracle/);
});

test('fake completeness, exceeded budgets and missing conservative coverage cannot reuse this result',()=>{
  const fixture=heightEnvelopeQueryFixture(field),original=read('probe/actual.bin');
  const index=fixture.cases.findIndex((c,i)=>!c.invalid&&original.readFloatLE(i*16+8)===0&&c.expected.min>c.global.min);
  assert.ok(index>=0);
  const fake=Buffer.from(original);fake.writeFloatLE(1,index*16+8);assert.throws(()=>checkHeightEnvelopeQuery(fixture,fake));
  const over=Buffer.from(original);over.writeFloatLE(fixture.cases[0].budget+1,12);assert.throws(()=>checkHeightEnvelopeQuery(fixture,over));
});
