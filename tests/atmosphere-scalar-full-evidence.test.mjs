import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../docs/evidence/atmosphere-scalar-full-compare-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
const json=name=>JSON.parse(read(name));
const sha=b=>createHash('sha256').update(b).digest('hex');
test('actual ordered scalar queries match original atmosphere and retain nonempty raw witness',()=>{
  assert.equal(json('owner.json').passed,true);assert.equal(json('report.json').passed,true);
  const report=json('request-tiles-sun-0-horizon.json'),headers=read('request-tiles-sun-0-horizon.bin');
  assert.equal(report.scalarQueries,true);assert.equal(report.admitted,174572);
  assert.equal(report.overflow,0);assert.equal(report.captureTileIndex,312);
  let sum=0;
  for(let i=0;i<640;i++){const at=i*32;sum+=headers.readUInt32LE(at);assert.equal(headers.readUInt32LE(at+4),0);assert.equal(headers.readUInt32LE(at+8),1);}
  assert.equal(sum,174572);
  const rows=read('request-first-tile-sun-0-horizon.bin');assert.equal(rows.length,300*64);
  const keys=new Set();
  for(let at=0;at<rows.length;at+=64){
    assert.equal(rows.readUInt32LE(at+12),rows.readUInt32LE(at+56));
    assert.ok(Number.isFinite(rows.readFloatLE(at+56)));
    assert.equal(rows.readUInt32LE(at+52),1);assert.equal(rows.readUInt32LE(at+60),1);
    assert.equal(rows.readUInt32LE(at+40)>>>31,1);assert.ok((rows.readUInt32LE(at+40)&0x7fffffff)<12);
    assert.equal(rows.readUInt32LE(at+44),0x41514752);
    const key=[rows.readUInt32LE(at+32),rows.readUInt32LE(at+36),rows.readUInt32LE(at+48)].join(':');
    assert.ok(!keys.has(key));keys.add(key);
  }
  const a=read('hdr-sun-0-horizon-canonical.bin'),b=read('hdr-sun-0-horizon-candidate.bin'),hdr=json('hdr-sun-0-horizon.json');
  assert.ok(a.equals(b));assert.equal(a.length,512*320*8);
  assert.equal(sha(a),hdr.raw.canonicalSha256);assert.equal(sha(b),hdr.raw.candidateSha256);
});
