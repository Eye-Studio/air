import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../docs/evidence/atmosphere-horizon-large-batch-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
const json=name=>JSON.parse(read(name));
const sha=b=>createHash('sha256').update(b).digest('hex');
test('actual32-tile candidate retains exact output but remains slower than canonical',()=>{
  assert.equal(json('owner.json').passed,true);const manifest=json('selected-manifest.json');
  for(const forced of [false,true]){
    const name='sun-0-horizon'+(forced?'-forced-repair':''),report=json('request-tiles-'+name+'.json');
    assert.equal(report.queryCapacity,65536);assert.equal(report.requestBufferBytes,4194336);
    assert.equal(report.tiles.length,32);assert.equal(report.captureTileIndex,15);
    assert.equal(report.admitted,174572);assert.equal(report.attempts,174572);assert.equal(report.overflow,0);
    assert.equal(report.fallbacks,forced?1:0);assert.equal(report.byteExact,true);
    const t=read('stage-times-'+name+'.bin'),time=json('stage-times-'+name+'.json');
    assert.equal(t.length,32);const ticks=Array.from({length:4},(_,i)=>t.readBigUInt64LE(i*8));
    assert.ok(ticks[0]<ticks[1]&&ticks[1]<=ticks[2]&&ticks[2]<ticks[3]);
    assert.equal(time.canonicalMs,Number(ticks[1]-ticks[0])/1e6);assert.equal(time.candidateMs,Number(ticks[3]-ticks[2])/1e6);
    assert.ok(time.candidateMs>time.canonicalMs,'Adverse result is not speed acceptance');
    const row=read('selected-'+name+'.bin');assert.equal(row.length,64);
    assert.equal(row.readFloatLE(12),forced?1:0);assert.equal(row.readUInt32LE(60),forced?0:1);
    assert.deepEqual([32,36,48].map(offset=>row.readUInt32LE(offset)),[192,156,0]);
    const entry=manifest.cases.find(item=>item.name===name);assert.equal(entry.slot,39168);assert.equal(sha(row),entry.selectedSha256);
    const hdr=json('hdr-'+name+'.json');
    for(const role of ['canonical','candidate'])assert.equal(sha(readFileSync(new URL('../docs/evidence/atmosphere-horizon-repair-full-20261112/hdr-'+name+'-'+role+'.bin',import.meta.url))),hdr.raw[role+'Sha256']);
  }
});
