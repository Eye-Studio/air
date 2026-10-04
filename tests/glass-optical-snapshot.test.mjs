import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeGlassOpticalSnapshot,decodeGlassOpticalSnapshot} from '../engine/water/optical-snapshot.mjs';
const metadata={frame:79,resolution:[384,384],camera:Array(20).fill(0),shader:'fixture',shaderHash:'a'.repeat(64)};
const buffers={field:new Uint8Array(128),components:new Uint8Array(8194*16),status:new Uint8Array(32)};
test('snapshot preserves exact accepted bytes and metadata with bounded decoding',()=>{
  buffers.field[127]=231;buffers.status[31]=19;
  const bytes=encodeGlassOpticalSnapshot(metadata,buffers),decoded=decodeGlassOpticalSnapshot(bytes);
  assert.equal(decoded.header.frame,79);assert.deepEqual(decoded.header.camera,metadata.camera);
  for(const name of Object.keys(buffers))assert.deepEqual(decoded.buffers[name],buffers[name]);
  assert.throws(()=>decodeGlassOpticalSnapshot(bytes.subarray(0,bytes.length-1)),/length mismatch/);
  assert.throws(()=>decodeGlassOpticalSnapshot(new Uint8Array([...bytes,0])),/length mismatch/);
});
test('snapshot rejects malformed metadata, sizes and truncated envelope',()=>{
  for(const patch of [{frame:-1},{resolution:[400,400]},{camera:[0]},{shaderHash:'x'},{shader:''}])
    assert.throws(()=>encodeGlassOpticalSnapshot({...metadata,...patch},buffers));
  assert.throws(()=>encodeGlassOpticalSnapshot(metadata,{...buffers,field:new Uint8Array(127)}));
  assert.throws(()=>decodeGlassOpticalSnapshot(new Uint8Array(3)));
  assert.throws(()=>decodeGlassOpticalSnapshot(new Uint8Array([255,255,255,255])),/header size/);
});
