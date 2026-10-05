import test from 'node:test';
import assert from 'node:assert/strict';
import { makeGlassContactReactionFixtures, validateGlassContactReaction } from './glass-contact-reaction-fixture.mjs';

test('contact fixtures carry independent impulses, fixed-origin moments and floor exclusion', () => {
  const fixtures = makeGlassContactReactionFixtures();
  assert.equal(fixtures.length, 11);
  for (const fixture of fixtures) {
    assert.equal(fixture.input.length, 32);
    const actual = new Float32Array(16);
    actual[3] = Number(fixture.accepted);
    actual.set(fixture.expectedLinear, 8); actual.set(fixture.expectedMoment, 12);
    assert.equal(validateGlassContactReaction(fixture, actual).passed, true);
    actual[8] += .01;
    assert.throws(() => validateGlassContactReaction(fixture, actual), /linear/);
  }
});

test('oracle rejects stale rejection, malformed payloads and wrong torque origin', () => {
  const fixtures = makeGlassContactReactionFixtures();
  assert.throws(() => validateGlassContactReaction(fixtures[0], new Float32Array(15)), /invalid/);
  const actual = new Float32Array(16); actual[3] = 1;
  actual.set(fixtures[5].expectedLinear, 8); actual.set([0, 0, -.015], 12);
  assert.throws(() => validateGlassContactReaction(fixtures[5], actual), /moment/);
  actual[8] = NaN;
  assert.throws(() => validateGlassContactReaction(fixtures[5], actual), /invalid/);
});
