import test from 'node:test';
import assert from 'node:assert/strict';
import {packReliefWavefront,decodeReliefWavefront} from '../tools/relief-wavefront-packet.mjs';
test('host split endpoints are enclosed rather than rounded inward',()=>{
  const batch=[{ray:0,lo:.1,hi:12345.6789,epoch:8,id:3}],rays=[{origin:[1,2,3],direction:[0,1,0]}];
  const p=packReliefWavefront(batch,rays,[0,1,2,3]);assert.equal(p.length,96);
  assert.ok(p.readFloatLE(32)<=batch[0].lo);assert.ok(p.readFloatLE(36)>=batch[0].hi);
  assert.equal(p.readUInt32LE(60),3);
});
test('decoded bounds preserve ticket identities and reject unfinished state',()=>{
  const batch=[{epoch:8,id:3}],p=Buffer.alloc(96);p.writeFloatLE(1,0);p.writeFloatLE(2,4);p.writeUInt32LE(2,64);
  [4,31,3,0].forEach((v,i)=>p.writeUInt32LE(v,80+i*4));
  assert.deepEqual(decodeReliefWavefront(batch,p),[{epoch:8,id:3,status:'known',lo:1,hi:2}]);
  p.writeUInt32LE(0,80);assert.throws(()=>decodeReliefWavefront(batch,p));
});
