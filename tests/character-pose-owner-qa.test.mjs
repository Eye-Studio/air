import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, omitPass, packetsFromProbeCase } from '../qa/character-pose-owner.mjs';
import { buildCharacterPoseChainFixture } from '../tools/character-pose-chain-fixture.mjs';

test('browser repacking preserves actual bind storage, bones and uniform geometry', async () => {
  const c = (await buildCharacterPoseChainFixture('identity')).cases[0];
  const input = packetsFromProbeCase(c,1);
  assert.deepEqual([...new Uint32Array(input.staticPacket.storage.buffer)],c.bindings[0]);
  assert.deepEqual([...new Uint32Array(input.framePacket.boneMatrices.buffer)],c.bindings[1]);
  const frame = [...new Uint32Array(input.framePacket.params.buffer)];
  const support = [...new Uint32Array(input.supportPacket.params.buffer)];
  frame[37] = c.bindings[2][37]; support[25] = c.support.params[25];
  assert.deepEqual(frame,c.bindings[2]);
  assert.deepEqual(support,c.support.params);
});

test('browser fixture exercises upward-only penetration correction and real tail groups', () => {
  const a = fixture(), b = fixture(65,.5,2,a.staticPacket);
  assert.equal(a.staticPacket.vertexCount,65);
  assert.equal(a.supportPacket.groupCount,2);
  assert.equal(new Float32Array(a.supportPacket.params.buffer)[13],-2);
  assert.equal(b.staticPacket,a.staticPacket);
  assert.equal(b.framePacket.boneMatrices[13],.5);
  assert.equal(fixture(129).supportPacket.groupCount,3);
});

test('negative control omits exactly one pass without mutating producer/oracle input', () => {
  const labels = [], raw = {beginComputePass: desc => {labels.push(desc.label);return desc;}};
  const wrapper = omitPass(raw,'character-skin');
  const omitted = wrapper.beginComputePass({label:'character-skin'});
  omitted.setPipeline(null); omitted.setBindGroup(0,null); omitted.dispatchWorkgroups(1); omitted.end();
  assert.deepEqual(wrapper.beginComputePass({label:'character-support-partial'}),{label:'character-support-partial'});
  assert.deepEqual(labels,['character-support-partial']);
});
