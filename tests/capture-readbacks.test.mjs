import test from 'node:test';
import assert from 'node:assert/strict';
import {captureReadbacks} from '../tools/helpers/capture-readbacks.mjs';
const shared=()=>new Map([[0,Buffer.alloc(4)],[5,Buffer.alloc(4)],[9,Buffer.alloc(4)]]);

test('two deferred image copies keep different output until each read completes',()=>{
  const common=shared(),options={deferred:true,allocate:()=>Buffer.alloc(4)};
  const a=captureReadbacks(common,[0,5,9],options),b=captureReadbacks(common,[0,5,9],options);
  for(const key of a.keys()){
    a.get(key).writeUInt32LE(11);b.get(key).writeUInt32LE(23);common.get(key).writeUInt32LE(47);
    assert.equal(a.get(key).readUInt32LE(),11);assert.equal(b.get(key).readUInt32LE(),23);
    assert.notEqual(a.get(key),b.get(key));
  }
});
test('immediate and imageless captures avoid unnecessary allocations; invalid reuse rejects',()=>{
  const common=shared();
  assert.equal(captureReadbacks(common,[5],{deferred:false}).get(5),common.get(5));
  assert.equal(captureReadbacks(common,[],{deferred:true}).size,0);
  assert.throws(()=>captureReadbacks(common,[5],{deferred:true,allocate:key=>common.get(key)}));
  assert.throws(()=>captureReadbacks(common,[5,5],{deferred:false}));
  assert.throws(()=>captureReadbacks(common,[7],{deferred:false}));
});
