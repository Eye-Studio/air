import test from 'node:test';
import assert from 'node:assert/strict';
import {validationCases,checkValidationReadback} from '../tools/atmosphere-scalar-validation-gpu.mjs';

test('fixture uses exact 32+64 byte ABI and discriminating ready/epoch/results',()=>{
  const cases=validationCases();assert.equal(cases.length,15);
  const byName=Object.fromEntries(cases.map(c=>[c.name,c]));
  for(const item of cases){assert.equal(item.bytes.length,96);assert.equal(item.bytes.readUInt32LE(76),0x41514752);}
  assert.equal(byName['positive-hit'].bytes.readFloatLE(44),12.5);
  assert.equal(byName['negative-hit'].bytes.readFloatLE(44),-1);
  assert.equal(byName['negative-zero'].bytes.readUInt32LE(44),0x80000000);
  assert.equal(byName['missing-original-ready'].bytes.readUInt32LE(72),0);
  assert.equal(byName['nan-ready'].bytes.readUInt32LE(88),0x7fc00000);
  assert.equal(byName['stale-record'].bytes.readUInt32LE(84),6);
  assert.equal(byName['stale-query'].bytes.readUInt32LE(92),6);
});

test('checker rejects missed negatives, extra counter increments and record mutation',()=>{
  for(const item of validationCases()){
    const output=Buffer.from(item.bytes);output.writeUInt32LE(item.expected,4);
    checkValidationReadback(item.bytes,output,item.expected);
    const counter=Buffer.from(output);counter.writeUInt32LE(item.expected+1,4);
    assert.throws(()=>checkValidationReadback(item.bytes,counter,item.expected));
    output[95]^=1;assert.throws(()=>checkValidationReadback(item.bytes,output,item.expected));
  }
});
