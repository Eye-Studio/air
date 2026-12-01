import assert from 'node:assert/strict';
import test from 'node:test';
import { BMNG_PYRAMID } from '../engine/world/bmng-pyramid-source.mjs';
import { createStaticBmngRoot, staticBmngMember } from '../tools/static-bmng-root.mjs';

test('external HTTP root routes only canonical pinned-pack member names', () => {
  const member = suffix => staticBmngMember(BMNG_PYRAMID.root + '/' + suffix);
  for (const name of ['manifest.json', 'base-manifest.json', 'levels/7.json', 'columns/7/255.json', '7/255/127.jpg']) {
    assert.equal(member(name + '?cache=1'), name);
  }
  for (const name of ['index.html', 'rows/7/1.json', '../manifest.json', '%2e%2e/manifest.json',
    '7/256/0.jpg', '7/0/128.jpg', '7/0/01.jpg', '7\\0\\2.jpg', '7/0/0.jpg:stream']) {
    assert.equal(member(name), null);
  }
  assert.equal(staticBmngMember('/assets/world/terrain/manifest.json'), null);
  assert.throws(() => createStaticBmngRoot('assets'), /absolute/);
});
