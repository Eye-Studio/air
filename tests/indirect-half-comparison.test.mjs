import test from 'node:test';
import assert from 'node:assert/strict';
import {compareIndirectHalfFrames} from '../tools/helpers/indirect-half-comparison.mjs';
test('indirect comparison accepts only finite positive nonvacuous radiance and exact metadata',()=>{
  const a=Buffer.alloc(32*8);for(let i=0;i<32;i++){for(let c=0;c<3;c++)a.writeUInt16LE(0x3c00,i*8+c*2);a.writeUInt16LE(0x4740,i*8+6);}
  assert.equal(compareIndirectHalfFrames(a,a).changed,0);
  const b=Buffer.from(a);b.writeUInt16LE(0x3c01,0);assert.equal(compareIndirectHalfFrames(a,b).passed,true);
  b.writeUInt16LE(0x3c02,0);assert.equal(compareIndirectHalfFrames(a,b).passed,false);
  b.writeUInt16LE(0x7e00,0);assert.throws(()=>compareIndirectHalfFrames(a,b));
  b.writeUInt16LE(0,0);b.writeUInt16LE(0,6);assert.throws(()=>compareIndirectHalfFrames(a,b));
});
