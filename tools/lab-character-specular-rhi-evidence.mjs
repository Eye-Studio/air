import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { summarizeMs } from './rocket-idle-cpu-profile.mjs';

const sequence = ['reference', 'candidate', 'candidate', 'reference', 'reference', 'candidate'];
const cases = [3, 0, 2, 2.5].flatMap(mode => [0, 1].map(pose => ({ mode, pose })));
const pixelDifference = (a, b) => {
  assert.equal(a.length, b.length); let pixels = 0;
  for (let p = 0; p < a.length; p += 4) if (a[p] !== b[p] || a[p + 1] !== b[p + 1] || a[p + 2] !== b[p + 2]) pixels++;
  return pixels;
};

/** Full frozen RHI conformance and separate all-state cost gate. Not browser FPS. */
export function validateLabCharacterSpecularRhi({ report, cleanup, metadata, read }) {
  assert.equal(report.schema, 1); assert.equal(report.diagnosticOnly, true);
  assert.deepEqual(report.sequence, sequence); assert.deepEqual(report.cases, cases);
  assert.deepEqual(report.errors, []); assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.device, { physicalRequests: 1, borrowedReturns: 1, storageBuffers: 8 });
  assert.equal(report.lease.physicalSameDevice, true); assert.equal(report.lease.sharedPipelineCache, true);
  assert.equal(report.cache.pending, 0); assert.ok(report.cache.hits > 0);
  assert.equal(metadata.triangleCount, 94800); assert.equal(metadata.poseCount, 2);
  assert.notEqual(metadata.poses[0].packetSha256, metadata.poses[1].packetSha256);
  assert.equal(metadata.authoredSphereCount, 16); assert.equal(metadata.sphereCount, 17);
  assert.equal(metadata.controlMirror.name, 'qa.shadow-reflection-mirror');
  assert.equal(metadata.lineLightCount, 2); assert.equal(metadata.boxCount, 8);
  for (const path of ['assets/lab/floor_smoked_oak.png', 'assets/lab/wall_plaster.jpg',
    'assets/character/textures/spacesuit_3d_model_metallic.PNG', 'assets/character/textures/Normal.png',
    'assets/character/textures/spacesuit_3d_model_roughness.PNG']) assert.match(report.assets[path].sha256, /^[0-9a-f]{64}$/);
  assert.ok(!Object.keys(report.assets).some(path => /earth_bmng|black_marble/.test(path)), 'Lab must not fetch planetary images');
  const receiverLoop = report.specularQueryContract?.queryScheduling === 'receiver-loop';
  assert.ok(!report.specularQueryContract || receiverLoop, 'Explicit supported full-RHI graph contract required');
  if (receiverLoop) {
    assert.deepEqual(report.specularQueryContract.excludedSceneBindings, [17]);
    const codes = report.modules.map(module => {
      const data = read(module.name); assert.equal(createHash('sha256').update(data).digest('hex'), module.sha256); return data.toString();
    });
    const query = codes.filter(code => code.includes('fn specularMain(') && code.includes('fn specularEvaluateQuery('));
    assert.equal(query.length, 1);
    assert.match(query[0], /for \(var emitter = 0u; emitter < emitterCount; emitter\+\+\)/);
    assert.match(query[0], /if \(gid.z >= 1u\) \{ return; \}/);
  }
  assert.deepEqual(cleanup.failures, []); assert.deepEqual(cleanup.errors, []); assert.deepEqual(cleanup.warnings, []);
  assert.equal(cleanup.lease.releases, 2); assert.equal(cleanup.budget.liveBytes, 0); assert.deepEqual(cleanup.budget.live, []);
  assert.equal(cleanup.budget.created, cleanup.budget.destroyed); assert.equal(cleanup.budget.created, 212);
  assert.ok(cleanup.budget.peakBytes > 0 && cleanup.budget.peakBytes <= 2 * 1024 ** 3);
  const samples = { reference: cases.map(() => []), candidate: cases.map(() => []) };
  const phase = { reference: cases.map(() => []), candidate: cases.map(() => []) };
  assert.equal(report.cohorts.length, 6);
  for (const [index, cohort] of report.cohorts.entries()) {
    assert.equal(cohort.index, index); assert.equal(cohort.owner, sequence[index]); assert.equal(cohort.states.length, 8);
    assert.equal(cohort.ready.core.state, 'ready'); assert.equal(cohort.ready.reflection.base, 'ready');
    assert.equal(cohort.ready.timing.available, true);
    for (const [stateIndex, state] of cohort.states.entries()) {
      assert.deepEqual({ mode: state.mode, pose: state.pose }, cases[stateIndex]); assert.equal(state.stateIndex, stateIndex);
      assert.equal(state.gpu.length, 40); assert.equal(state.cpu.length, 28);
      assert.equal(state.uniforms.format, 'cpu-f32-u32/v1'); assert.equal(state.uniforms.wordCount, 124);
      assert.equal(state.uniforms.words.length, 124);
      const f32 = new Float32Array(new Uint32Array(state.uniforms.words).buffer);
      assert.deepEqual([f32[0], f32[1], f32[13], f32[14], f32[18], f32[90]], [512, 320, 1, state.mode, 1, 2]);
      assert.deepEqual([f32[98], f32[99], f32[88], f32[89]], [-189599, 1648056, 0, 0]);
      for (const frame of state.gpu) {
        assert.ok(Number.isFinite(frame.gpuFrameMs) && frame.gpuFrameMs > 0); assert.equal(frame.gpuPassTruncated, false);
        for (const pass of ['pro-trace', 'direct-tiled-light-transport', 'specular-tiled-light-transport', 'beginRenderPass'])
          assert.ok(Number.isFinite(frame.gpuPassMs[pass]) && frame.gpuPassMs[pass] > 0);
      }
      for (const row of state.cpu) {
        assert.ok(Number.isFinite(row.submitMs) && row.submitMs >= 0);
        assert.deepEqual(row.counters, { buffers: 0, textures: 0, externalUploads: 0 });
      }
      const name = `cohort${index}-state${stateIndex}`; assert.equal(state.image, name);
      const pixels = read(name + '.rgba'); assert.equal(pixels.length, 1024 * 640 * 4);
      assert.ok(pixels.equals(read(`cohort0-state${stateIndex}.rgba`)), 'Every candidate/repeat frame must match canonical');
      samples[cohort.owner][stateIndex].push(...state.gpu.slice(12).map(frame => frame.gpuFrameMs));
      phase[cohort.owner][stateIndex].push(...state.gpu.slice(12).map(frame => frame.gpuPassMs['specular-tiled-light-transport']));
    }
  }
  const actorChanged = pixelDifference(read('actor-on.rgba'), read('actor-off.rgba'));
  const shadowChanged = pixelDifference(read('actor-on.rgba'), read('shadow-off.rgba'));
  assert.equal(report.witness.actorPixels, actorChanged); assert.ok(actorChanged > 100);
  assert.equal(report.witness.shadowPixels, shadowChanged); assert.ok(shadowChanged > 0);
  const one = report.witness.oneTile; assert.equal(one.timed, false);
  assert.deepEqual([one.view.resolutionWidth, one.view.resolutionHeight], [256, 160]);
  const flags = read('candidate-one-tile-flags.bin'); assert.equal(flags.length, 256 * 160 * 180); assert.equal(one.arenaBytes, flags.length);
  let positive = 0;
  for (let at = 0; at < flags.length; at += 4) {
    const value = flags.readFloatLE(at), lane = (at / 4) % 45;
    assert.ok(value === 0 || value === 1); if (lane < 5 || lane >= 15) assert.equal(value, 0);
    positive += value;
  }
  assert.equal(positive, one.positiveFlags); assert.ok(positive > 0);
  const states = cases.map((setting, index) => {
    assert.equal(samples.reference[index].length, 84); assert.equal(samples.candidate[index].length, 84);
    const reference = summarizeMs(samples.reference[index]), candidate = summarizeMs(samples.candidate[index]);
    return { ...setting, reference, candidate, medianRatio: candidate.medianMs / reference.medianMs,
      p95Ratio: candidate.p95Ms / reference.p95Ms,
      specularReference: summarizeMs(phase.reference[index]), specularCandidate: summarizeMs(phase.candidate[index]) };
  });
  return { receiverLoop, states, actorChanged, shadowChanged, positiveFlags: positive,
    imagesExact: true, resourcesReleased: true,
    performanceAccepted: states.every(state => state.medianRatio <= 1.05 && state.p95Ratio <= 1.05),
    promotionAccepted: false, scope: 'Frozen full-RHI lab plus QA mirror/full astronaut; not ordinary browser, Rocket3FPS, native or gameplay performance acceptance.' };
}
