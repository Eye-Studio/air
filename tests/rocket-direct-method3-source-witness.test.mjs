import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  ENTRY_POINT,
  MAIN_NO_LINE_WATER_PROFILE,
  METHOD3_VARIANT,
  ORDINARY_DRY_ROCKET_DIRECT,
  PASS_ID,
  RELIEF_CAPABILITY,
  RETAINED_COMBINED_METHOD_P95_FAILURES,
  SCOPE,
  STAGE_FILE,
  assertExplicitMethod3Admission,
  assembleOrdinaryDryRocketDirectLocal,
  buildRocketDirectMethod3SourceWitness,
  classifyLocalShadowMethod,
  specializeDirectLocalMethod3,
  verifyMainRocketLineWaterOptions,
} from '../tools/rocket-direct-method3-source-witness.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex');

test('main Rocket line/water options and native no-line/water profile are exact', () => {
  const verified = verifyMainRocketLineWaterOptions();
  assert.equal(verified.rocket.lineLighting, true);
  assert.equal(verified.rocket.primaryWater, false);
  assert.deepEqual(verified.noLineWaterNativeProfile, MAIN_NO_LINE_WATER_PROFILE);
  assert.equal(MAIN_NO_LINE_WATER_PROFILE.lineLighting, false);
  assert.equal(MAIN_NO_LINE_WATER_PROFILE.primaryWater, false);
  assert.match(verified.note, /NOT world-dry/);
  assert.match(SCOPE, /source-only/);
});

test('explicit method3 admission rejects silent defaults and near-3', () => {
  assert.throws(() => assertExplicitMethod3Admission({}), /admitted:true/);
  assert.throws(() => assertExplicitMethod3Admission({
    method: 3, variant: METHOD3_VARIANT,
  }), /admitted:true/);
  assert.throws(() => assertExplicitMethod3Admission({
    method: 2.5, variant: METHOD3_VARIANT, admitted: true,
  }), /method=3/);
  assert.throws(() => assertExplicitMethod3Admission({
    method: Math.fround(2.500001), variant: METHOD3_VARIANT, admitted: true,
  }), /method=3/);
  assert.throws(() => assertExplicitMethod3Admission({
    method: 3, variant: 'sampled4/sampled3', admitted: true,
  }), /variant/);
  const choice = assertExplicitMethod3Admission({
    method: 3, variant: METHOD3_VARIANT, admitted: true,
  });
  assert.equal(choice.key, 'analytic/analytic');
  assert.equal(classifyLocalShadowMethod(3).key, METHOD3_VARIANT);
});

test('live ordinary dry Rocket single-point-v3 Direct LOCAL assembles directLighting', async () => {
  const assembled = await assembleOrdinaryDryRocketDirectLocal();
  assert.equal(assembled.activeProfiles.passId, PASS_ID);
  assert.equal(assembled.activeProfiles.entryPoint, ENTRY_POINT);
  assert.equal(assembled.activeProfiles.reliefSourceCapability, RELIEF_CAPABILITY);
  assert.equal(assembled.activeProfiles.primaryWater, false);
  assert.equal(assembled.activeProfiles.lineLighting, true);
  assert.equal(assembled.activeProfiles.bytesPerPixel, 16);
  assert.ok(assembled.stages.includes(STAGE_FILE));
  assert.match(assembled.source, /\bfn\s+directMain\s*\(/);
  assert.match(assembled.source, /\bfn\s+headlampShadow\s*\(/);
  assert.match(assembled.source, /\bfn\s+lineLightIrradiance\s*\(/);
  await assert.rejects(() => assembleOrdinaryDryRocketDirectLocal({
    ...ORDINARY_DRY_ROCKET_DIRECT, lineLighting: false,
  }), /lineLighting:true/);
  await assert.rejects(() => assembleOrdinaryDryRocketDirectLocal({
    ...ORDINARY_DRY_ROCKET_DIRECT, primaryWater: true,
  }), /primaryWater:false/);
  await assert.rejects(() => assembleOrdinaryDryRocketDirectLocal({
    ...ORDINARY_DRY_ROCKET_DIRECT, reliefSourceCapability: 'point-pair-v3-v4',
  }), /single-point-v3/);
});

test('admitted method3 witness specializes Direct LOCAL and records source-only hashes/pressure', async () => {
  const report = await buildRocketDirectMethod3SourceWitness({
    method: 3, variant: METHOD3_VARIANT, admitted: true,
  });
  assert.equal(report.label, 'source-only');
  assert.match(report.scope, /source-only/);
  assert.equal(report.artifactsWritten, false);
  assert.equal(report.activeProfiles.passId, PASS_ID);
  assert.equal(report.abi.compactBytes, 16);
  assert.ok(RETAINED_COMBINED_METHOD_P95_FAILURES.every((row) => report.retainedCombinedMethodP95Failures.includes(row)));
  assert.ok(report.retainedCombinedMethodP95Failures.some((row) => /P95 \+9\.375%/.test(row)));

  assert.equal(report.status, 'specialized');
  assert.equal(report.classify.key, METHOD3_VARIANT);
  assert.equal(report.generic.sha256, '6cdc2ae7b4db8b482295ed0328c0cf2e89fe367b406f3e7239a00d0c1d1f5d4e');
  assert.equal(report.candidate.sha256, '53fae2391a12af16cb7ece0d801e2d3497a562f997f327d8e6b914837976788a');
  assert.notEqual(report.candidate.sha256, report.generic.sha256);
  assert.equal(report.candidate.sha256, sha(report.candidate.specializedSource));
  assert.ok(report.candidate.erasedBytes > 0);
  assert.ok(Number(report.generic.callPressure.expandedSourceChars)
    > Number(report.candidate.callPressure.expandedSourceChars));
  assert.match(report.generic.callPressure.note, /not compile cost/);

  const specialized = report.candidate.specializedSource;
  const sel = (await assembleOrdinaryDryRocketDirectLocal()).window.EngineWgslModuleSelector;
  const head = sel.functionRange(specialized, 'headlampShadow').text;
  const line = sel.functionRange(specialized, 'lineLightIrradiance').text;
  assert.doesNotMatch(head, /flags0\.z\s*<\s*0\.5/);
  assert.doesNotMatch(head, /flags0\.z\s*<\s*2\.5/);
  assert.doesNotMatch(line, /flags0\.z\s*>\s*2\.5/);
  assert.doesNotMatch(line, /flags0\.z\s*>\s*1\.5/);
  assert.doesNotMatch(specialized, /\bgroundSurface\b/);
  assert.doesNotMatch(specialized, /\bblockedMask\b/);
});

test('missing admission or wrong variant reports no-op without guessing', async () => {
  const silent = await buildRocketDirectMethod3SourceWitness({});
  assert.equal(silent.status, 'no-op');
  assert.match(silent.reason, /admitted:true/);
  assert.equal(silent.candidate, null);
  assert.ok(silent.generic.sha256);

  const wrong = await buildRocketDirectMethod3SourceWitness({
    method: 1, variant: 'sampled4/single', admitted: true,
  });
  assert.equal(wrong.status, 'no-op');
  assert.match(wrong.reason, /method=3/);
  assert.equal(wrong.candidate, null);
});

test('specialize rejects drifted headlamp body rather than guessing', async () => {
  const assembled = await assembleOrdinaryDryRocketDirectLocal();
  const poisoned = assembled.source.replace(
    assembled.window.EngineWgslModuleSelector.functionRange(assembled.source, 'headlampShadow').text,
    'fn headlampShadow(pos: vec3f, normal: vec3f) -> f32 { return 1.0; }\n',
  );
  assert.throws(() => specializeDirectLocalMethod3(poisoned, {
    method: 3, variant: METHOD3_VARIANT, admitted: true,
    selector: assembled.window.EngineWgslModuleSelector,
    ray: assembled.ray,
  }), /drift|Missing/);
});
