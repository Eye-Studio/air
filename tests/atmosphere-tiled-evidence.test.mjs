import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {atmosphereQueryTiles} from '../rhi/atmosphere-query-tiles.mjs';
const root=new URL('../docs/evidence/atmosphere-tiled-full-frame-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
const json=name=>JSON.parse(read(name));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
test('actual tiled atmosphere covers full frame with bounded storage and zero dropped requests',()=>{
  assert.equal(json('owner.json').passed,true);assert.equal(json('report.json').passed,true);
  const report=json('request-tiles-sun-0-horizon.json'),headers=read('request-tiles-sun-0-horizon.bin');
  const plan=atmosphereQueryTiles({width:512,height:320,capacity:4096,maxRequestsPerPixel:12});
  assert.equal(headers.length,plan.count*32);assert.equal(report.requestBufferBytes,262176);
  let sum=0,overflow=0,active=0,index=0;
  for(const tile of plan){
    const at=index*32,count=headers.readUInt32LE(at),dropped=headers.readUInt32LE(at+4);
    assert.equal(headers.readUInt32LE(at+8),1);assert.equal(headers.readUInt32LE(at+12),0);
    assert.deepEqual([16,20,24,28].map(n=>headers.readUInt32LE(at+n)),[tile.x,tile.y,tile.width,tile.height]);
    assert.equal(count,report.tiles[index].count);assert.ok(count<=tile.maxRequests);assert.equal(dropped,0);
    sum+=count;overflow+=dropped;if(count)active++;index++;
  }
  assert.equal(sum,174572);assert.equal(overflow,0);assert.equal(active,144);assert.equal(report.byteExact,true);
  const a=read('hdr-sun-0-horizon-canonical.bin'),b=read('hdr-sun-0-horizon-candidate.bin');
  assert.ok(a.equals(b));assert.equal(a.length,512*320*8);
  const hdr=json('hdr-sun-0-horizon.json');assert.equal(sha(a),hdr.raw.canonicalSha256);assert.equal(sha(b),hdr.raw.candidateSha256);
  const records=read('request-first-tile-sun-0-horizon.bin');assert.equal(records.length,report.tiles[0].count*64);
  const identities=new Set();
  for(let at=0;at<records.length;at+=64){
    const x=records.readUInt32LE(at+32),y=records.readUInt32LE(at+36),key=[x,y,records.readUInt32LE(at+48)].join(':');
    assert.ok(x<report.tiles[0].width&&y<report.tiles[0].height);
    assert.ok(records.readUInt32LE(at+40)<12);assert.equal(records.readUInt32LE(at+44),0x41514752);
    assert.equal(records.readUInt32LE(at+52),1);assert.ok(!identities.has(key));identities.add(key);
  }
});
