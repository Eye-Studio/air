import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeIndirectFieldError} from '../tools/helpers/indirect-field-error.mjs';

function fixture(){
  const ref=Buffer.alloc(192*8),material=Buffer.alloc(ref.length);
  for(let i=0;i<192;i++){
    for(let c=0;c<3;c++)ref.writeUInt16LE(0x3c00,i*8+c*2);ref.writeUInt16LE(0x4740,i*8+6);
    material.writeUInt16LE(i<64?0x3c00:0,i*8+4);material.writeUInt16LE(i<128?0xbc00:0,i*8+6);
  }
  return{ref,material,candidate:Buffer.from(ref)};
}

test('field accuracy gates require nonvacuous floor, house and other light with bounded image error',()=>{
  const {ref,material,candidate}=fixture();for(let i=0;i<192;i++)candidate.writeUInt16LE(0x3c01,i*8);
  const r=summarizeIndirectFieldError(ref,candidate,material);assert.equal(r.passed,true);assert.equal(r.groups.house.pixels,64);
  assert.ok(r.groups.all.relativeL1<.001);assert.equal(r.groups.all.changed,192);
  assert.equal(summarizeIndirectFieldError(ref,ref,material).passed,false,'Unchanged output cannot prove lookup use');
});

test('large local errors, black light, nonfinite values and metadata drift cannot qualify',()=>{
  const {ref,material,candidate}=fixture();candidate.writeUInt16LE(0x4000,0);assert.equal(summarizeIndirectFieldError(ref,candidate,material).passed,false);
  candidate.writeUInt16LE(0x7e00,0);assert.throws(()=>summarizeIndirectFieldError(ref,candidate,material));
  candidate.set(ref);candidate.writeUInt16LE(0,6);assert.throws(()=>summarizeIndirectFieldError(ref,candidate,material));
  const black=Buffer.alloc(ref.length);for(let at=6;at<black.length;at+=8)black.writeUInt16LE(0x4740,at);
  assert.equal(summarizeIndirectFieldError(black,black,material).passed,false);
  const invalid=Buffer.from(material);invalid.writeUInt16LE(0x7e00,4);assert.throws(()=>summarizeIndirectFieldError(ref,ref,invalid));
});
