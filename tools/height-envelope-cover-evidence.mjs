import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {heightEnvelopeQueryFixture,checkHeightEnvelopeQuery} from './height-envelope-query-fixture.mjs';
import {heightEnvelopeCoverProbe} from './height-envelope-cover-gpu.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export function verifyHeightEnvelopeCover(read,{field}){
  const json=name=>JSON.parse(read(name)),owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,9);
  assert.equal(report.adapter.isFallbackAdapter,false);assert.equal(report.fieldSha256,sha(field));
  assert.equal(report.repeats,16);assert.ok(Number.isFinite(report.prepareMs)&&report.prepareMs>=0);
  const fixture=heightEnvelopeQueryFixture(field);assert.equal(report.queries,fixture.cases.length);
  assert.equal(report.packetSha256,sha(fixture.packet));assert.deepEqual(json('probe/cases.json'),fixture.cases);
  assert.ok(read('probe/input.bin').equals(fixture.input));
  assert.equal(read('probe/shader.wgsl').toString(),heightEnvelopeCoverProbe(fixture.cases.length));
  assert.ok(!json('probe/diagnostics.json').some(row=>row.type==='error'));
  const exact=checkHeightEnvelopeQuery(fixture,read('probe/exact.bin'));assert.deepEqual(report.exact,exact);
  const bytes=read('probe/cover.bin');assert.equal(bytes.length,fixture.cases.length*16);
  let covered=0,invalid=0,maxNodes=0,tighterThanGlobal=0,exactCover=0;
  for(const [index,c]of fixture.cases.entries()){
    const [lo,hi,kind,nodes]=[0,4,8,12].map(offset=>bytes.readFloatLE(index*16+offset));
    assert.ok([lo,hi,kind,nodes].every(Number.isFinite)&&lo<=hi);
    if(c.invalid){assert.deepEqual([lo,hi,kind,nodes],[c.global.min,c.global.max,0,0]);invalid++;}
    else{
      assert.equal(kind,2,'Cover must NOT claim exact reduction flag1');
      assert.ok(Number.isInteger(nodes)&&nodes>=1&&nodes<=8);
      // expected is recomputed from independent CPU grid queries, not packet extrema.
      assert.ok(lo<=c.expected.min&&hi>=c.expected.max,'Independent rectangle enclosure: '+index);
      assert.ok(lo>=c.global.min&&hi<=c.global.max,'Cover lies within conservative global extrema');
      if(lo>c.global.min||hi<c.global.max)tighterThanGlobal++;
      if(lo===c.expected.min&&hi===c.expected.max)exactCover++;
      covered++;
    }
    maxNodes=Math.max(maxNodes,nodes);
  }
  assert.deepEqual(report.cover,{covered,invalid,maxNodes});
  const raw=read('probe/timestamps.bin');assert.equal(raw.length,32);
  const t=Array.from({length:4},(_,i)=>raw.readBigUInt64LE(i*8));
  assert.ok(t.every(v=>v!==0xffffffffffffffffn));
  assert.ok(t[0]<=t[1]&&t[1]<=t[2]&&t[2]<=t[3]&&t[3]>t[0]);
  for(const duration of [t[1]-t[0],t[3]-t[2]])assert.ok(duration<=BigInt(Number.MAX_SAFE_INTEGER));
  const timing={timestampsNs:t.map(String),exactBatchMs:Number(t[1]-t[0])/1e6,
    coverBatchMs:Number(t[3]-t[2])/1e6,zeroDurationIsUnresolved:true};
  assert.deepEqual(report.timing,timing);
  return {covered,invalid,maxNodes,tighterThanGlobal,exactCover,exact,repeats:16,timing,
    scope:'Conservative texel covers only; fixed exact-then-cover 16-dispatch batch timestamps, not FPS, P95, field/ray/RHI or runtime acceptance'};
}
