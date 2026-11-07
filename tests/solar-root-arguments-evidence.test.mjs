import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { analyzeSolarRootArguments } from '../tools/solar-root-arguments.mjs';

test('actual post-wrap root inputs and state survive exact byte packets and standalone exports',()=>{
  const root=new URL('../docs/evidence/solar-root-arguments-20261107/',import.meta.url);
  const manifest=JSON.parse(readFileSync(new URL('manifest.json',root)));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  const get=name=>{
    const a=manifest.files.find(x=>x.file===name+'.gz');assert.ok(a);
    const b=gunzipSync(readFileSync(new URL(a.file,root)),{maxOutputLength:4*1024*1024});
    assert.equal(b.length,a.bytes);assert.equal(sha(b),a.sha256);return b;
  };
  const raw=get('report.json');assert.equal(sha(raw),'6e160502a81f16691519e2f79fa51227327eed8c85ccf2f6e3b0034bcfe2690c');
  const r=JSON.parse(raw),image=get('observer.rgba16float'),actual=analyzeSolarRootArguments(image);
  assert.deepEqual(JSON.parse(JSON.stringify(actual)),r.analysis);
  assert.equal(r.repeatsEqual,true);assert.ok(r.repeatHashes.every(hash=>hash===sha(image)));
  assert.equal(r.performanceAccepted,false);assert.equal(r.ordinaryAccepted,false);
  const args=get('arguments.bin'),queries=get('queries.bin'),bounds=get('bounds.bin');
  assert.equal(args.length,176);assert.equal(queries.length,64);assert.equal(bounds.length,16);
  actual.packets.forEach((p,i)=>{
    assert.equal(p.words.length,22);p.words.forEach((word,k)=>assert.equal(args.readUInt32LE(i*88+k*4),word));
    assert.ok(queries.subarray(i*32,i*32+12).equals(args.subarray(i*88,i*88+12)));
    assert.ok(queries.subarray(i*32+16,i*32+28).equals(args.subarray(i*88+12,i*88+24)));
    assert.equal(queries.readUInt32LE(i*32+12),0);assert.equal(queries.readUInt32LE(i*32+28),0);
    assert.ok(bounds.subarray(i*8,i*8+8).equals(args.subarray(i*88+80,i*88+88)));
    assert.equal(p.numericHealth.allFinite,true);assert.equal(p.status.termination,'budgetExhausted');
    assert.equal(p.status.sampleIndex,0);assert.equal(p.status.steps,1024);
    assert.equal(p.retries,0);assert.equal(p.repeatedT,0);assert.equal(p.acceptedAdvances,1024);
    assert.equal(p.initialT,p.minT);assert.equal(p.minT,Math.fround(.01));assert.equal(p.maxT,Math.fround(1e12));
    assert.ok(p.stateTrace[0]>p.initialTrace[0]);assert.ok(p.initialTrace[2]<3&&p.stateTrace[2]<3);
  });
  assert.deepEqual(actual.packets.map(p=>p.stateT),[1720.4532470703125,1320.3372802734375]);
  const stages=JSON.parse(get('stages.json'));assert.equal(stages.diagnostic.fieldOrder.length,22);
  assert.equal(stages.diagnostic.offlineOnly,true);assert.equal(stages.diagnostic.qualityAccepted,false);
  const rows=get('stdout.log').toString().trim().split(/\r?\n/).map(x=>JSON.parse(x)).filter(x=>Number.isInteger(x.repeat));
  assert.equal(rows.length,2);rows.forEach((row,i)=>{
    assert.equal(row.repeat,i);assert.equal(row.outputSha256,sha(image));assert.equal(row.exact,false);
    assert.equal(row.nonfiniteHalfWords,0);assert.equal(row.mismatchedHalfWords,1723871);assert.equal(row.performanceAccepted,false);
  });
  const guard=JSON.parse(get('guard.json').toString().replace(/^\uFEFF/,''));
  assert.equal(guard.childId,24144);assert.equal(guard.exitCode,1);assert.equal(guard.failure,null);
  assert.deepEqual(guard.cleanupErrors,[]);assert.equal(guard.captureSha256,r.captureSha256);
  assert.equal(guard.clockPolicy,'unaltered');assert.match(get('stderr.log').toString(),/not bit-exact/);
});
