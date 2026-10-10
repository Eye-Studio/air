import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCharacterSupportFixture } from '../tools/character-support-fixture.mjs';
import { packCharacterGpuSupportUniform } from '../engine/character/gpu-support-packet.mjs';

test('support fixtures cover all vertices and up-only/no-snap/airborne semantics', async () => {
  const fixture = await buildCharacterSupportFixture();
  assert.equal(fixture.cases.length,15);
  for (const c of fixture.cases) {
    const params = new Float32Array(Uint32Array.from(c.bindings[2]).buffer);
    const ints = new Uint32Array(params.buffer), count = ints[20], groups = ints[23];
    assert.equal(c.bindings[0].length,count*8);
    assert.equal(groups,Math.ceil(count/64));
    assert.equal(c.expected.length,groups*4+24);
    assert.deepEqual(c.stages.map(s=>s.entry_point),['characterSupportPartial','characterSupportFinalize']);
    assert.deepEqual(c.stages[0].dispatch,[groups,1,1]);
    assert.ok(c.expected.every(Number.isFinite));
    const final = c.expected.slice(groups*4,groups*4+16);
    assert.deepEqual(final.slice(0,12),Array.from(params.slice(0,12)));
    const details = c.expected.slice(-4);
    assert.equal(details[2],0); assert.equal(details[3],0);
    if (c.name.startsWith('snap-')) assert.ok(details[1]>0);
    else { assert.equal(details[1],0); assert.deepEqual(final,Array.from(params.slice(0,16))); }
  }
});

test('independent controls require both passes and correct final lamp', async () => {
  const baseline = await buildCharacterSupportFixture();
  const wrong = await buildCharacterSupportFixture('negative');
  assert.notDeepEqual(wrong.cases[0].expected,baseline.cases[0].expected);
  const omitted = await buildCharacterSupportFixture('missing-final');
  assert.equal(omitted.cases[0].stages.length,1);
  assert.deepEqual(omitted.cases[0].expected,baseline.cases[0].expected);
  const reversed = await buildCharacterSupportFixture('reversed');
  assert.equal(reversed.cases[0].stages[0].entry_point,'characterSupportFinalize');
  assert.deepEqual(reversed.cases[0].expected,baseline.cases[0].expected);
});

test('independent uniform bytes agree with owned packer including rounded planetary up', async () => {
  for (const mode of ['small','arbitrary-up']) {
    const fixture = await buildCharacterSupportFixture(mode);
    for (const c of fixture.cases) {
      const ints = Uint32Array.from(c.bindings[2]), p = new Float32Array(ints.buffer);
      const packet = packCharacterGpuSupportUniform({ revision:1, modelMatrix:p.slice(0,16),
        up:{x:p[16],y:p[17],z:p[18]}, targetFootHeight:p[19], vertexCount:ints[20],
        vertexCapacity:ints[21], headlampIndex:ints[22], grounded:ints[24] });
      assert.deepEqual(Array.from(packet.words),c.bindings[2]);
    }
  }
});

test('full authored support keeps one rest-selected headlamp vertex across animation', async () => {
  let restHead;
  for (const mode of ['authored-idle','authored-running','authored-jumping']) {
    const fixture = await buildCharacterSupportFixture(mode);
    const c = fixture.cases[0], params = Uint32Array.from(c.bindings[2]);
    restHead ??= params[22];
    assert.equal(params[22],restHead);
    assert.equal(params[20],65691);
    assert.equal(params[23],1027);
  }
});
