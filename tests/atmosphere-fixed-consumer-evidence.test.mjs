import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../docs/evidence/atmosphere-fixed-consumer-full-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
const json=name=>JSON.parse(read(name));
const sha=b=>createHash('sha256').update(b).digest('hex');
test('actual fixed-slot consumer uses every result without canonical fallback and preserves HDR',()=>{
  assert.equal(json('owner.json').passed,true);assert.equal(json('report.json').passed,true);
  const report=json('request-tiles-sun-0-horizon.json'),header=read('request-tiles-sun-0-horizon.bin');
  assert.equal(report.fixedSlots,true);assert.equal(report.admitted,174572);
  assert.equal(report.attempts,174572);assert.equal(report.fallbacks,0);assert.equal(report.overflow,0);
  assert.equal(header.length,640*32);let count=0,attempts=0;
  for(let i=0;i<640;i++){
    const at=i*32,stats=header.readUInt32LE(at+12),n=header.readUInt32LE(at);
    assert.equal(header.readUInt32LE(at+4),0);assert.equal(stats&65535,0);assert.equal(stats>>>16,n);
    count+=n;attempts+=stats>>>16;
  }
  assert.equal(count,174572);assert.equal(attempts,count);
  const rows=read('request-first-tile-sun-0-horizon.bin'),tile=report.tiles[report.captureTileIndex];
  assert.equal(rows.length,4096*64);let valid=0;
  for(let slot=0;slot<4096;slot++){
    const at=slot*64,x=rows.readUInt32LE(at+32),y=rows.readUInt32LE(at+36),ordinal=rows.readUInt32LE(at+48);
    if(rows.readUInt32LE(at+52)!==1||x<tile.x||x>=tile.x+tile.width||y<tile.y||y>=tile.y+tile.height)continue;
    valid++;assert.equal(((y-tile.y)*tile.width+x-tile.x)*12+ordinal,slot);
    assert.equal(rows.readUInt32LE(at+60),1);assert.equal(rows.readUInt32LE(at+44),0x41514752);
    assert.ok(Number.isFinite(rows.readFloatLE(at+56)));
  }
  assert.equal(valid,300);assert.equal(valid,tile.count);
  const a=read('hdr-sun-0-horizon-canonical.bin'),b=read('hdr-sun-0-horizon-candidate.bin'),hdr=json('hdr-sun-0-horizon.json');
  assert.ok(a.equals(b));assert.equal(a.length,512*320*8);
  assert.equal(sha(a),hdr.raw.canonicalSha256);assert.equal(sha(b),hdr.raw.candidateSha256);
});
