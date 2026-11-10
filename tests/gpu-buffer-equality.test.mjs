import test from 'node:test';
import assert from 'node:assert/strict';
import {inspect} from 'node:util';
import {assertGpuBufferEqual} from '../tools/helpers/gpu-buffer-equality.mjs';

test('equal actual GPU readbacks accept without structural formatting',()=>{
  assertGpuBufferEqual(Buffer.alloc(2*1024*1024,37),Buffer.alloc(2*1024*1024,37));
});
test('a dense multi-megabyte mismatch has bounded diagnostics and never retains payloads in the error',()=>{
  const a=Buffer.alloc(2*1024*1024,1),b=Buffer.alloc(a.length,2);
  assert.throws(()=>assertGpuBufferEqual(a,b,'dense difference'),error=>{
    assert.equal(error.actual,false);assert.equal(error.expected,true);
    const report=JSON.parse(error.message);assert.equal(report.firstDifferentByte,0);
    assert.equal(report.actual.bytes,a.length);assert.equal(report.expected.bytes,b.length);
    assert.ok(error.message.length<600);assert.ok(inspect(error).length<4000);return true;
  });
  assert.throws(()=>assertGpuBufferEqual(Buffer.from([1]),Buffer.from([1,2])),/firstDifferentByte/);
});
