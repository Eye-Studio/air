import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../docs/evidence/atmosphere-horizon-stage-times-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
const json=name=>JSON.parse(read(name));
test('raw GPU timings retain the slow 640-tile outcome rather than claiming a speed win',()=>{
  assert.equal(json('owner.json').passed,true);assert.equal(json('report.json').passed,true);
  for(const forced of [false,true]){
    const name='sun-0-horizon'+(forced?'-forced-repair':''),raw=read('stage-times-'+name+'.bin');
    assert.equal(raw.length,32);const t=Array.from({length:4},(_,i)=>raw.readBigUInt64LE(i*8));
    assert.ok(t[0]<t[1]&&t[1]<=t[2]&&t[2]<t[3]);const report=json('stage-times-'+name+'.json');
    assert.equal(report.canonicalMs,Number(t[1]-t[0])/1e6);assert.equal(report.candidateMs,Number(t[3]-t[2])/1e6);
    assert.ok(report.candidateMs>report.canonicalMs*10,'Retain adverse observed result');
    const counts=json('request-tiles-'+name+'.json');assert.equal(counts.attempts,174572);assert.equal(counts.fallbacks,forced?1:0);
    const hdr=json('hdr-'+name+'.json');
    for(const role of ['canonical','candidate']){
      const reference=readFileSync(new URL('../docs/evidence/atmosphere-horizon-repair-full-20261112/hdr-'+name+'-'+role+'.bin',import.meta.url));
      assert.equal(createHash('sha256').update(reference).digest('hex'),hdr.raw[role+'Sha256']);
    }
  }
});
