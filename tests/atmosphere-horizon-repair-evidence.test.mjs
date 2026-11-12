import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../docs/evidence/atmosphere-horizon-repair-full-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
const json=name=>JSON.parse(read(name));
const sha=b=>createHash('sha256').update(b).digest('hex');
test('actual fast horizon consumes all results and canonical repair restores forced poisoned pixel',()=>{
  assert.equal(json('owner.json').passed,true);assert.equal(json('report.json').passed,true);
  for(const forced of [false,true]){
    const name='sun-0-horizon'+(forced?'-forced-repair':''),report=json('request-tiles-'+name+'.json');
    assert.equal(report.horizonRepair,true);assert.equal(report.forcedRepair,forced);
    assert.equal(report.admitted,174572);assert.equal(report.attempts,174572);
    assert.equal(report.fallbacks,forced?1:0);assert.equal(report.overflow,0);assert.equal(report.byteExact,true);
    const epoch=forced?2:1,headers=read('request-tiles-'+name+'.bin');let attempts=0,fallbacks=0;
    for(let i=0;i<640;i++){
      const at=i*32,n=headers.readUInt32LE(at),stats=headers.readUInt32LE(at+12);
      assert.equal(headers.readUInt32LE(at+4),0);assert.equal(headers.readUInt32LE(at+8),epoch);
      assert.equal(stats>>>16,n);attempts+=stats>>>16;fallbacks+=stats&65535;
    }
    assert.equal(attempts,174572);assert.equal(fallbacks,forced?1:0);
    const rows=read('request-first-tile-'+name+'.bin'),at=2304*64;
    assert.deepEqual([32,36,48].map(offset=>rows.readUInt32LE(at+offset)),[192,156,0]);
    assert.equal(rows.readUInt32LE(at+52),epoch);assert.equal(rows.readUInt32LE(at+60),forced?0:epoch);
    assert.equal(rows.readFloatLE(at+12),forced?1:0);
    const a=read('hdr-'+name+'-canonical.bin'),b=read('hdr-'+name+'-candidate.bin'),hdr=json('hdr-'+name+'.json');
    assert.ok(a.equals(b));assert.equal(a.length,512*320*8);
    assert.equal(sha(a),hdr.raw.canonicalSha256);assert.equal(sha(b),hdr.raw.candidateSha256);
  }
  assert.ok(read('qaForcePoison.wgsl').includes(Buffer.from('textureStore(fxColor,vec2i(192,156),vec4f(-8.0,-8.0,-8.0,1.0))')));
  assert.ok(!read('atmosphere-query-resolve.wgsl').includes(Buffer.from('fn intersectGravityBody(')));
});
