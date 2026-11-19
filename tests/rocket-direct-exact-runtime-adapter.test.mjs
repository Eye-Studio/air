import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  ENTRY_POINT_REQUIRED,
  EXACT_DIRECT_FEATURE_OPTIONS,
  EXACT_DIRECT_WORKLOAD_PROFILE,
  METHOD3_VARIANT,
  OPEN_RUNTIME_GATES,
  PASS_ID_REQUIRED,
  PINNED_CANDIDATE_SHA256,
  PINNED_GENERIC_SHA256,
  RELIEF_CAPABILITY_REQUIRED,
  SCOPE,
  assertExactDirectFeatureOptions,
  assertExactDirectWorkloadProfile,
  buildExactDirectRuntimeAdmission,
  resolveExactPinnedDirectRuntimeSources,
} from '../tools/rocket-direct-exact-runtime-adapter.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex');

test('feature options fail closed on point-pair / wet / no-line mismatches', () => {
  assert.equal(RELIEF_CAPABILITY_REQUIRED, 'single-point-v3');
  assert.equal(EXACT_DIRECT_FEATURE_OPTIONS.reliefSourceCapability, 'single-point-v3');
  assert.deepEqual(assertExactDirectFeatureOptions(EXACT_DIRECT_FEATURE_OPTIONS),
    EXACT_DIRECT_FEATURE_OPTIONS);
  assert.throws(() => assertExactDirectFeatureOptions({
    ...EXACT_DIRECT_FEATURE_OPTIONS,
    reliefSourceCapability: 'point-pair-v3-v4',
  }), /reliefSourceCapability/);
  assert.throws(() => assertExactDirectFeatureOptions({
    ...EXACT_DIRECT_FEATURE_OPTIONS,
    primaryWater: true,
  }), /primaryWater/);
  assert.throws(() => assertExactDirectFeatureOptions({
    ...EXACT_DIRECT_FEATURE_OPTIONS,
    lineLighting: false,
  }), /lineLighting/);
  assert.throws(() => assertExactDirectFeatureOptions({
    ...EXACT_DIRECT_FEATURE_OPTIONS,
    cloudTransport: true,
  }), /cloudTransport/);
  assert.throws(() => assertExactDirectFeatureOptions({}), /reliefSourceCapability/);
});

test('workload profile requires Direct pass, entry, and three bind groups', () => {
  const ok = assertExactDirectWorkloadProfile({
    passId: PASS_ID_REQUIRED,
    entryPoint: ENTRY_POINT_REQUIRED,
    bindGroupCount: 3,
    layoutKeys: ['scene', 'shade', 'transport-write'],
    controlStage: 'direct',
    engineRegistration: false,
    demand: EXACT_DIRECT_FEATURE_OPTIONS,
  });
  assert.equal(ok.passId, 'directLighting');
  assert.equal(ok.entryPoint, 'directMain');
  assert.equal(ok.bindGroupCount, 3);
  assert.throws(() => assertExactDirectWorkloadProfile({
    passId: 'specularLighting',
    entryPoint: ENTRY_POINT_REQUIRED,
    bindGroupCount: 3,
  }), /passId/);
  assert.throws(() => assertExactDirectWorkloadProfile({
    passId: PASS_ID_REQUIRED,
    entryPoint: 'specularMain',
    bindGroupCount: 3,
  }), /entryPoint/);
  assert.throws(() => assertExactDirectWorkloadProfile({
    passId: PASS_ID_REQUIRED,
    entryPoint: ENTRY_POINT_REQUIRED,
    bindGroupCount: 2,
  }), /bindGroups/);
  assert.throws(() => assertExactDirectWorkloadProfile({
    passId: PASS_ID_REQUIRED,
    entryPoint: ENTRY_POINT_REQUIRED,
    bindGroupCount: 3,
    controlStage: 'specular',
  }), /controlStage/);
  assert.throws(() => assertExactDirectWorkloadProfile({
    passId: PASS_ID_REQUIRED,
    entryPoint: ENTRY_POINT_REQUIRED,
    bindGroupCount: 3,
    engineRegistration: true,
  }), /engineRegistration/);
});

test('generic SHA mismatch rejects before candidate supply', async () => {
  await assert.rejects(() => resolveExactPinnedDirectRuntimeSources({
    resolveSources: async () => ({
      pins: {
        generic: { sha256: '0'.repeat(64), bytes: 1 },
        candidate: { sha256: PINNED_CANDIDATE_SHA256, bytes: 1 },
      },
      genericSource: 'not-the-pinned-generic',
      candidateSource: 'candidate-must-not-leak',
      activeProfiles: {
        reliefSourceCapability: 'single-point-v3',
        primaryWater: false,
        lineLighting: true,
        cloudTransport: false,
      },
    }),
  }), /live generic SHA mismatch before candidate supply/);
});

test('live single-point-v3 pins authenticate then admit candidate', async () => {
  const sources = await resolveExactPinnedDirectRuntimeSources();
  assert.equal(sources.admitted, true);
  assert.equal(sources.runtimeExecuted, false);
  assert.equal(sources.runtimePassClaimed, false);
  assert.equal(sources.pins.generic.sha256, PINNED_GENERIC_SHA256);
  assert.equal(sources.pins.candidate.sha256, PINNED_CANDIDATE_SHA256);
  assert.equal(sha(sources.genericSource), PINNED_GENERIC_SHA256);
  assert.equal(sha(sources.candidateSource), PINNED_CANDIDATE_SHA256);
  assert.equal(sources.passId, 'directLighting');
  assert.equal(sources.entryPoint, 'directMain');
  assert.equal(sources.reliefSourceCapability, 'single-point-v3');
  assert.equal(METHOD3_VARIANT, 'analytic/analytic');
  assert.equal(EXACT_DIRECT_WORKLOAD_PROFILE.demand.reliefSourceCapability, 'single-point-v3');
});

test('admission bundles bind/entry profile without claiming GPU runtime', async () => {
  const admission = await buildExactDirectRuntimeAdmission();
  assert.equal(admission.admitted, true);
  assert.equal(admission.runtimeExecuted, false);
  assert.equal(admission.runtimePassClaimed, false);
  assert.equal(admission.gpu, false);
  assert.equal(admission.image, false);
  assert.equal(admission.fps, null);
  assert.equal(admission.bindGroups.length, 3);
  assert.equal(admission.contracts.passLayouts.direct, 'shade');
  assert.equal(admission.workload.passId, PASS_ID_REQUIRED);
  assert.equal(admission.workload.entryPoint, ENTRY_POINT_REQUIRED);
  assert.equal(admission.pins.generic.sha256, PINNED_GENERIC_SHA256);
  assert.equal(admission.pins.candidate.sha256, PINNED_CANDIDATE_SHA256);
  assert.match(SCOPE, /QA adapter only/);
  assert.ok(OPEN_RUNTIME_GATES.some((g) => /single-point-v3/.test(g)));
  assert.ok(OPEN_RUNTIME_GATES.some((g) => /harness wiring/.test(g)));
});
