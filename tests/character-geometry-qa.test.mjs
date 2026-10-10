import test from 'node:test';
import assert from 'node:assert/strict';
import { geometryOracle } from '../qa/character-geometry-owner.mjs';

test('geometry QA oracle preserves source UV/remap and separate previous positions', () => {
  const current = Float32Array.of(1,2,3,17,0,1,0,0,4,5,6,17,1,0,0,0);
  const previous = Float32Array.of(7,8,9,16,0,1,0,0,10,11,12,16,1,0,0,0);
  const uv = Float32Array.of(.25,.5,.75,1);
  const out = geometryOracle(current,previous,uv,Uint32Array.of(1,0,1),true);
  assert.deepEqual([...out.raster], [
    4,5,6,1,0,0,.75,1,10,11,12,0,
    1,2,3,0,1,0,.25,.5,7,8,9,0,
    4,5,6,1,0,0,.75,1,10,11,12,0,
  ]);
  assert.deepEqual([...out.refit], [1,2,3,4,5,6,.25,.5,.75,1]);
  const reset = geometryOracle(current,null,uv,Uint32Array.of(1),false);
  assert.deepEqual([...reset.raster.slice(8,11)], [4,5,6]);
  assert.equal(current[3],17);
});

test('importing pose QA helpers does not install controls into another QA page', async () => {
  const oldDocument = globalThis.document;
  let listeners = 0;
  globalThis.document = {getElementById: id => id === 'authored' ? null :
    {addEventListener() { listeners++; }}};
  try {
    await import('../qa/character-pose-owner.mjs?foreign-page');
    assert.equal(listeners,0);
  } finally {
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  }
});
