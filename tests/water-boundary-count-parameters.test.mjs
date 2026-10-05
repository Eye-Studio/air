import test from 'node:test';
import assert from 'node:assert/strict';
import { packBoundaryCountParameters, validateBoundaryCountSnapshot } from '../rhi/liquid-boundary-count-gpu.mjs';

test('boundary snapshot count capacity avoids unsigned overflow and preserves empty producer',()=>{
  assert.deepEqual(Array.from(packBoundaryCountParameters({countF:483,staticB:631,producerCapacity:8192,boundaryCapacity:8823})),[483,631,8192,8823]);
  for(const extra of [{countF:65536},{staticB:9000},{producerCapacity:9000},{countF:-1},{boundaryCapacity:1.2}])
    assert.throws(()=>packBoundaryCountParameters({countF:483,staticB:631,producerCapacity:8192,boundaryCapacity:8823,...extra}));
  assert.equal(packBoundaryCountParameters({countF:0,producerCapacity:0,boundaryCapacity:0})[0],0);
});
test('boundary count buffer ABI/usage/alias validation is fail closed',()=>{
  const usage={STORAGE:128,COPY_SRC:4}, buffer={size:16,usage:132};
  assert.equal(validateBoundaryCountSnapshot({buffer},usage),buffer);
  for(const b of [{size:12,usage:132},{size:16,usage:128},{size:16,usage:4},null])
    assert.throws(()=>validateBoundaryCountSnapshot({buffer:b},usage));
  assert.throws(()=>validateBoundaryCountSnapshot({buffer},usage,[buffer]));
});
