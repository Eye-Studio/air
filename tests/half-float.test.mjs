import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeHalf} from '../tools/helpers/half-float.mjs';

test('binary16 zero, subnormal, normal, extrema and special values decode exactly',()=>{
  for(const [word,value]of [[0,0],[0x8000,-0],[1,2**-24],[0x3ff,1023*2**-24],
    [0x400,2**-14],[0x3c00,1],[0xc000,-2],[0x7bff,65504],[0x7c00,Infinity],[0xfc00,-Infinity]])
    assert.ok(Object.is(decodeHalf(word),value),word.toString(16));
  for(const word of [0x7c01,0x7fff,0xffff])assert.ok(Number.isNaN(decodeHalf(word)));
  for(const word of [-1,65536,.5,NaN,Infinity,null,'1'])assert.throws(()=>decodeHalf(word));
});
