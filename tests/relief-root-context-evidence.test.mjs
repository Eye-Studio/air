import test from 'node:test';
import assert from 'node:assert/strict';
import {loadAuthenticatedCapture} from './helpers/authenticated-capture.mjs';

test('raw context controls isolate split arithmetic while preserving failed historical gate',()=>{
  const c=loadAuthenticatedCapture('docs/evidence/relief-root-context-20261111');
  assert.equal(c.archive.promotion.approved,false);
  for(const run of ['context','seedContext']){
    assert.equal(c.json(run,'owner.json').code,0);
    const report=c.json(run,'probe/report.json');assert.deepEqual(report.errors,[]);
    for(const [index,row]of report.results.entries()){
      const actual=c.file(run,`probe/output-${index}.bin`),old=c.file(run,`probe/${row.variant?'candidate':'baseline'}.bin`);
      const split=c.file(run,`probe/v${row.variant}-1024.bin`);
      assert.equal(actual.length,10240*16);
      let hits=0,oldBitDiff=0,splitBitDiff=0;
      for(let i=0;i<10240;i++){
        const t=actual.readFloatLE(i*16),hit=row.kind==='scalar'?t>=0:actual.readFloatLE(i*16+4)===1;
        assert.ok(Number.isFinite(t));assert.equal(hit,old.readFloatLE(i*32)>=0);assert.equal(hit,split.readUInt32LE(i*96+80)===1);
        if(!hit)continue;hits++;
        oldBitDiff+=actual.readUInt32LE(i*16)!==old.readUInt32LE(i*32);
        splitBitDiff+=actual.readUInt32LE(i*16)!==split.readUInt32LE(i*96+72);
      }
      assert.equal(hits,row.hits);assert.equal(oldBitDiff,row.oldBitDiff);assert.equal(splitBitDiff,row.splitBitDiff);
      assert.equal(oldBitDiff,row.kind==='inline'?(row.variant?1761:1419):0);
      assert.equal(splitBitDiff,row.kind==='inline'?0:(row.variant?1761:1419));
    }
  }
});

test('seeded original field exactly completes scalar reference; directional gate remains failed',()=>{
  const c=loadAuthenticatedCapture('docs/evidence/relief-root-context-20261111');
  const report=c.json('seeded','probe/report.json');assert.equal(report.seeded,true);assert.equal(report.passed,false);
  assert.equal(c.json('seeded','owner.json').code,1);assert.deepEqual(report.errors,[]);
  const reference=c.file('seeded','probe/reference32768.bin');
  for(const variant of [0,1]){
    const first=c.file('seeded',`probe/v${variant}-1024.bin`),old=c.file('seeded',`probe/${variant?'candidate':'baseline'}.bin`);
    const final=c.file('seeded',`probe/v${variant}-final.bin`);let hits=0,different=0;
    for(let i=0;i<10240;i++){
      if(old.readFloatLE(i*32)>=0){assert.equal(first.readUInt32LE(i*96+80),1);assert.equal(first.readUInt32LE(i*96+72),old.readUInt32LE(i*32));}
      const hit=final.readUInt32LE(i*96+80)===1;assert.equal(hit,reference.readFloatLE(i*32)>=0);hits+=hit;
      if(hit)different+=final.readUInt32LE(i*96+72)!==reference.readUInt32LE(i*32);
    }
    assert.equal(hits,7168);assert.equal(different,variant?1405:0);
    assert.equal(report.results[variant].referenceRootBitDifferences,different);
    for(const suffix of ['split-final','terminal'])assert.ok(final.equals(c.file('seeded',`probe/v${variant}-${suffix}.bin`)));
  }
});

test('real serialized conservative-retry and pending epoch guards execute independently of failed distance gate',()=>{
  const c=loadAuthenticatedCapture('docs/evidence/relief-root-retry-20261111');
  assert.equal(c.json('firstStepFailure','owner.json').code,1);
  assert.match(c.file('firstStepFailure','stderr.log').toString(),/real conservative-retry boundary witness/);
  const report=c.json('boundary','probe/report.json');assert.equal(report.passed,false);assert.equal(report.retryControl,true);
  assert.deepEqual(report.errors,[]);assert.equal(c.archive.promotion.approved,false);
  for(const variant of [0,1]){
    const get=name=>c.file('boundary',`probe/v${variant}-${name}.bin`);
    const before=get('retry-before'),retry=get('retry-one'),after=get('retry-two');let witnesses=0;
    for(let i=0;i<10240;i++){
      const at=i*96;if(retry.readUInt32LE(at+80)!==0||retry.readFloatLE(at+76)!==1)continue;
      witnesses++;assert.ok(retry.subarray(at+48,at+72).equals(before.subarray(at+48,at+72)));
      assert.equal(retry.readUInt32LE(at+84),45);assert.equal(after.readUInt32LE(at+84),46);
      assert.equal(after.readFloatLE(at+76),0);
    }
    assert.equal(witnesses,2);assert.equal(report.results[variant].retryWitnesses,witnesses);
    assert.equal(report.results[variant].retryStep,45);
    for(const name of ['zero-epoch','pending-epoch']){
      const invalid=get(name);for(let i=0;i<10240;i++)assert.equal(invalid.readUInt32LE(i*96+80),3);
    }
  }
});
