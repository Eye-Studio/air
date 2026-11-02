import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeAtmosphereField} from './helpers/atmosphere-field-quality.mjs';

function compare(name,rgba,options={}){
  const a=new Float32Array([1,1,1,1,NaN,NaN,NaN,NaN]);
  const b=new Float32Array([...rgba,NaN,NaN,NaN,NaN]);
  return analyzeAtmosphereField({name,bits:32,width:1,height:1,row:32,
    reference:new Uint32Array(a.buffer),candidate:new Uint32Array(b.buffer),...options});
}
test('atmosphere quality excludes row padding but retains finite and exact-alpha requirements',()=>{
  assert.equal(compare('scene',[1,1,1,1]).pass,true);
  assert.equal(compare('hdr',[2,3,4,1]).pass,true);
  assert.equal(compare('hdr',[2,3,4,0]).pass,false);
  assert.equal(compare('direct',[NaN,1,1,1]).pass,false);
});
test('primary fields and original-original controls remain raw-bit exact',()=>{
  for(const name of ['primary','albedo','material','auxiliary'])assert.equal(compare(name,[1.001,1,1,1]).pass,false);
  assert.equal(compare('hdr',[1.001,1,1,1],{kind:'control'}).pass,false);
  assert.equal(compare('direct',[1,1,1,1],{kind:'control'}).pass,true);
});
test('actual display transfer accepts tiny errors and rejects visible scene errors',()=>{
  assert.equal(compare('scene',[1.0001,1,1,1]).pass,true);
  const failed=compare('scene',[10,10,10,1]);
  assert.equal(failed.pass,false);assert.ok(failed.displayRgb.mean>failed.thresholds.mean);
});
