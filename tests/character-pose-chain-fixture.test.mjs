import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCharacterPoseChainFixture } from '../tools/character-pose-chain-fixture.mjs';

test('chain fixtures provide only skin source inputs and independent support expectations', async () => {
  for (const mode of ['identity','threshold','normal-overflow','normal-underflow','zero-normal']) {
    const fixture = await buildCharacterPoseChainFixture(mode);
    const c = fixture.cases[0], skinFrame = c.bindings[2], support = c.support;
    assert.equal(c.bindings.length,3);
    assert.equal(skinFrame.length,40);
    assert.equal(c.bindings[0].length,skinFrame[32]*16);
    assert.equal(c.expected.length,skinFrame[32]*8);
    assert.equal(support.params.length,32);
    assert.equal(support.groups,Math.ceil(skinFrame[32]/64));
    assert.equal(support.expected.length,support.groups*4+24);
    assert.equal(support.before_skin,false); assert.equal(support.omit_skin,false);
    assert.ok(support.expected.every(Number.isFinite));
  }
});

test('chain control flags do not change the CPU expected pose', async () => {
  const normal = await buildCharacterPoseChainFixture('identity');
  for (const control of ['wrong-lamp','omit-skin','reversed']) {
    const c = (await buildCharacterPoseChainFixture('identity',control)).cases[0];
    assert.deepEqual(c.expected,normal.cases[0].expected);
    assert.deepEqual(c.bindings,normal.cases[0].bindings);
    if (control === 'wrong-lamp') assert.notDeepEqual(c.support.expected,normal.cases[0].support.expected);
    else assert.deepEqual(c.support.expected,normal.cases[0].support.expected);
    assert.equal(c.support.omit_skin,control==='omit-skin');
    assert.equal(c.support.before_skin,control==='reversed');
  }
  await assert.rejects(buildCharacterPoseChainFixture('identity','unknown'),/Unknown chain control/);
});
