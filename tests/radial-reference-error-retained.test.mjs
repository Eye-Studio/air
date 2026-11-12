import test from 'node:test';
import assert from 'node:assert/strict';
import {checkRetainedRadialReferenceError} from '../tools/radial-reference-error-retained.mjs';

test('authenticated retained GPU altitude samples fit the separate reference value-error model',()=>{
  const result=checkRetainedRadialReferenceError();
  assert.equal(result.samples,12305);
  assert.equal(result.unknown,1);
  assert.ok(result.zeroReserveFailures>0);
  assert.match(result.scope,/not new GPU execution/);
});
