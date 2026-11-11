import assert from 'node:assert/strict';
import { getRocketSpecularLightCases } from './rocket-specular-light-evidence.mjs';

/** Raw continuation/flag correctness, deliberately not a full-frame performance gate. */
export function validateSpecularCharacterShadowCapture({ result, input, seed, read }) {
  assert.equal(result.schema, 1); assert.equal(result.diagnosticOnly, true); assert.equal(result.passed, true);
  assert.equal(result.failure, null); assert.deepEqual(result.errors, []);
  assert.deepEqual(result.limits, { storageBuffers: 8 });
  assert.equal(result.resources.created, 23); assert.equal(result.resources.destroyed, 23);
  assert.deepEqual(input.params, { maxSpheres: 32, worldGeometry: false, globalRelief: false,
    primaryWater: false, orbitalGeometry: false, cloudTransport: false, lineLighting: true });
  assert.deepEqual(input.contract.excludedSceneBindings, [17]);
  assert.equal(input.contract.recordStride, 384); assert.equal(input.contract.flagStride, 180);
  assert.equal(input.contract.flagLanesPerRecord, 45); assert.equal(input.poses.length, 2);
  const receiverLoop = input.contract.queryScheduling === 'receiver-loop';
  assert.ok(receiverLoop || input.contract.queryScheduling === undefined, 'Explicit supported query schedule');
  assert.deepEqual(input.poses.map(p => p.seconds), [0, .4]);
  assert.notEqual(input.poses[0].packetHash, input.poses[1].packetHash);
  for (const pose of input.poses) {
    assert.equal(pose.triangleCount, 94800); assert.equal(pose.nodeCount, 189599);
    assert.equal(pose.triangleOffset, pose.nodeCount * 8);
    assert.equal(pose.packetBytes, (pose.triangleOffset + pose.triangleCount * 16) * 4);
    assert.match(pose.packetHash, /^[0-9a-f]{64}$/);
  }
  const { width, height, recordStride, offsets } = input.metadata, count = width * height;
  assert.equal(width, 32); assert.equal(height, 32); assert.equal(recordStride, 384);
  assert.equal(offsets['leaf.color'], 368); assert.equal(seed.length, count * 384);
  const cases = getRocketSpecularLightCases(), states = [], outputs = new Map();
  const expected = [0, 1].flatMap(poseIndex => [...cases.map((_, caseIndex) => ({ poseIndex, caseIndex, character: true })),
    ...(poseIndex === 0 ? [0, 3, 9].map(caseIndex => ({ poseIndex, caseIndex, character: false })) : [])]);
  assert.equal(result.states.length, expected.length);
  for (const [index, setting] of expected.entries()) {
    const state = result.states[index], { poseIndex, caseIndex, character } = setting;
    const name = `pose${poseIndex}-case${caseIndex}-${character ? 'character' : 'clear'}`;
    assert.equal(state.name, name); assert.equal(state.poseIndex, poseIndex); assert.equal(state.caseIndex, caseIndex);
    assert.equal(state.character, character); assert.equal(state.packetHash, input.poses[poseIndex].packetHash);
    const [lineCount, mode, headlampIntensity] = cases[caseIndex];
    assert.deepEqual([state.lineCount, state.mode, state.headlampIntensity], cases[caseIndex]);
    const rawUniforms = read(name + '-uniforms.bin'); assert.equal(rawUniforms.length, 124 * 4);
    const word = i => rawUniforms.readFloatLE(i * 4);
    assert.deepEqual([word(90), word(14), word(35), word(13), word(18)], [lineCount, mode, headlampIntensity, 1, 1]);
    assert.equal(word(98), character ? -input.poses[poseIndex].nodeCount : 0);
    assert.equal(word(99), character ? input.poses[poseIndex].triangleOffset : 0);
    assert.equal(word(87), 0); assert.equal(word(88), 0);
    const emitterCount = mode > 2.5 && !character ? (headlampIntensity > .001 ? 1 : 0)
      : lineCount === 0 && headlampIntensity <= .001 ? 0 : lineCount + 1;
    assert.equal(state.emitterCount, emitterCount);
    const reference = read(name + '-reference.bin'), candidate = read(name + '-candidate.bin'), flags = read(name + '-flags.bin');
    assert.equal(reference.length, count * 384); assert.ok(reference.equals(candidate));
    assert.equal(state.recordsEqual, true); assert.equal(flags.length, count * 180);
    let blocked = 0, visible = 0, untouched = 0;
    for (let record = 0; record < count; record++) {
      const at = record * 384;
      assert.ok(reference.subarray(at, at + 368).equals(seed.subarray(at, at + 368)));
      assert.ok(reference.subarray(at + 380, at + 384).equals(seed.subarray(at + 380, at + 384)));
      for (let c = 0; c < 3; c++) assert.ok(Number.isFinite(reference.readFloatLE(at + 368 + c * 4)));
      for (let lane = 0; lane < 45; lane++) {
        const offset = (record * 45 + lane) * 4, value = flags.readFloatLE(offset);
        const emitter = Math.floor(lane / 5), sample = lane % 5;
        const headlampSamples = mode < .5 ? 1 : mode < 2.5 ? 4 : 1;
        const lineSamples = mode > 2.5 ? 5 : mode > 1.5 ? 3 : 1;
        const written = emitter < emitterCount && (!receiverLoop || (emitter !== 0 || headlampIntensity > .001)
          && sample < (emitter === 0 ? headlampSamples : lineSamples));
        if (!written) { assert.equal(flags.readUInt32LE(offset), 0x7fc00000); untouched++; }
        else { assert.ok(value === 0 || value === 1); blocked += value; visible += 1 - value; }
      }
    }
    assert.deepEqual([state.blocked, state.visible, state.untouched], [blocked, visible, untouched]);
    states.push({ name, blocked, visible, untouched }); outputs.set(name, candidate);
  }
  assert.ok(states.some(s => s.blocked > 0)); assert.ok(states.some(s => s.visible > 0));
  const changes = [];
  for (const caseIndex of [0, 3, 9]) {
    const name = `pose0-case${caseIndex}-clear`, occupied = outputs.get(`pose0-case${caseIndex}-character`), clear = outputs.get(name);
    assert.equal(states.find(s => s.name === name).blocked, 0);
    let changed = 0;
    for (let record = 0; record < count; record++) {
      const at = record * 384 + 368;
      if (!clear.subarray(at, at + 12).equals(occupied.subarray(at, at + 12))) changed++;
    }
    assert.ok(changed > 0); assert.equal(result.states.find(s => s.name === name).changedReceiverPixels, changed);
    changes.push({ caseIndex, changed });
  }
  let animatedReceivers = 0;
  const a = outputs.get('pose0-case0-character'), b = outputs.get('pose1-case0-character');
  for (let record = 0; record < count; record++) {
    const at = record * 384 + 368;
    if (!a.subarray(at, at + 12).equals(b.subarray(at, at + 12))) animatedReceivers++;
  }
  assert.ok(animatedReceivers > 0, 'Actual pose change must reach consumed receiver radiance');
  return { states, changes, animatedReceivers, correctnessAccepted: true, promotionAccepted: false,
    scope: 'Full-mesh animated shadow continuation parity and positive cached-flag consumption; not full-frame, browser, performance or native acceptance.' };
}
