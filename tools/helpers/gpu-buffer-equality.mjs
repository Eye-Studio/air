import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

/** Never ask Node's structural diff to format multi-megabyte GPU readbacks. */
export function assertGpuBufferEqual(actual,expected,label='GPU bytes differ'){
  assert.ok(Buffer.isBuffer(actual)&&Buffer.isBuffer(expected),'GPU readback Buffers required');
  if(actual.equals(expected))return;
  let first=0;const limit=Math.min(actual.length,expected.length);
  while(first<limit&&actual[first]===expected[first])first++;
  const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
  assert.ok(false,JSON.stringify({label,firstDifferentByte:first,
    actual:{bytes:actual.length,sha256:sha(actual)},expected:{bytes:expected.length,sha256:sha(expected)}}));
}
