import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildCharacterAnyHitFixture } from '../tools/character-anyhit-fixture.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const positive=await buildCharacterAnyHitFixture(root);

test('any-hit fixture retains selected, pinned-original and independent CPU ports', () => {
  assert.equal(positive.expected.length,274);
  assert.equal(positive.baselineRevision,'dc33e7f7b464f90ce56b5712411eff563c9652dd');
  assert.match(positive.shader,/fn originalBvhHit/);
  assert.match(positive.shader,/fn characterBvhQuery/);
  assert.match(positive.shader,/let distance=characterBvhHit/);
  assert.equal(positive.expected[27][0],1);
  assert.equal(positive.expected[27][1],1);
  assert.equal(positive.input_stride,352);
  assert.equal(positive.record_stride,816);
  assert.equal(positive.inputs.length,274*88);
});

test('miss control changes only selected boolean, preserving original and CPU expectations', async () => {
  const negative=await buildCharacterAnyHitFixture(root,{missControl:true});
  assert.deepEqual(negative.inputs,positive.inputs);
  assert.deepEqual(negative.expected,positive.expected);
  assert.equal(negative.shader,positive.shader.replace(/let blocked=characterBvhQuery\([^\n]+\)>0\.0;/,'let blocked=false;'));
});
