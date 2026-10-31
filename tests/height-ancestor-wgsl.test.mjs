import test from 'node:test';
import assert from 'node:assert/strict';
import { createHeightRangeAncestorWGSL } from '../shaders/webgpu/height-range-ancestor.mjs';

test('GPU ancestor lookup uses supplied channels, bounded metadata and explicit reversed-zero rejection', () => {
  const source = createHeightRangeAncestorWGSL({ rangesName: 'ownRanges', levelsName: 'ownLevels' });
  assert.match(source, /arrayLength\(&ownRanges\)/);
  assert.match(source, /arrayLength\(&ownLevels\)/);
  assert.doesNotMatch(source, /heightAncestorRanges|heightAncestorLevels/);
  assert.match(source, /countLeadingZeros/);
  assert.match(source, /bitcast<u32>\(bounds\.x\)==0u.*0x80000000u/);
  assert.equal((source.match(/fn heightRangeAncestor\(/g) || []).length, 1);
  assert.doesNotMatch(source, /@group|@binding|var<workgroup>/);
});

test('GPU ancestor channel names reject injection, missing identifiers and aliases', () => {
  for (const rangesName of ['', 'a b', 'a;', '0buffer', null, 123]) {
    assert.throws(() => createHeightRangeAncestorWGSL({ rangesName }), TypeError);
  }
  assert.throws(() => createHeightRangeAncestorWGSL({ rangesName: 'same', levelsName: 'same' }), TypeError);
  assert.throws(() => createHeightRangeAncestorWGSL({ levelsName: 'x)' }), TypeError);
});
