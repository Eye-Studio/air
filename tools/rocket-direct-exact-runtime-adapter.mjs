/**
 * QA-only adapter: admit the two compile-ab Direct Lighting source pins into the
 * existing full-frame Rocket RHI harness path without duplicating that harness.
 *
 * Fail-closed: live single-point-v3 generic SHA must match the pin before any
 * candidate is supplied. Wrong bind/entry/workload/feature options reject.
 * Does not execute GPU/browser work and never claims a runtime pass.
 */
import { createHash } from 'node:crypto';
import {
  OPEN_RUNTIME_GATES as COMPILE_OPEN_RUNTIME_GATES,
  PINNED_CANDIDATE_SHA256,
  PINNED_GENERIC_SHA256,
  assertPinnedSources,
  loadDirectLightingBindGroups,
  resolvePinnedDirectSources,
} from './rocket-direct-method3-compile-ab.mjs';
import {
  ENTRY_POINT,
  METHOD3_VARIANT,
  ORDINARY_DRY_ROCKET_DIRECT,
  PASS_ID,
  RELIEF_CAPABILITY,
  STAGE_FILE,
} from './rocket-direct-method3-source-witness.mjs';

export const SCOPE =
  'QA adapter only: pin-auth Direct LOCAL sources for full-frame Rocket owner; not GPU/HDR/ABBAAB/FPS acceptance';
export { PINNED_GENERIC_SHA256, PINNED_CANDIDATE_SHA256, METHOD3_VARIANT };
export const PASS_ID_REQUIRED = PASS_ID;
export const ENTRY_POINT_REQUIRED = ENTRY_POINT;
export const RELIEF_CAPABILITY_REQUIRED = RELIEF_CAPABILITY;

/** Exact Direct Lighting workload profile shared with compile-ab (not Specular 384B pair demand). */
export const EXACT_DIRECT_WORKLOAD_PROFILE = Object.freeze({
  passId: PASS_ID,
  stageFile: STAGE_FILE,
  entryPoint: ENTRY_POINT,
  bindGroupCount: 3,
  layoutKeys: Object.freeze(['scene', 'shade', 'transport-write']),
  demand: Object.freeze({ ...ORDINARY_DRY_ROCKET_DIRECT }),
  method: 3,
  variant: METHOD3_VARIANT,
  controlStage: 'direct',
  engineRegistration: false,
});

/** Feature options that must match ordinary dry Rocket Direct LOCAL assembly. */
export const EXACT_DIRECT_FEATURE_OPTIONS = Object.freeze({
  reliefSourceCapability: RELIEF_CAPABILITY,
  primaryWater: false,
  lineLighting: true,
  cloudTransport: false,
  glassSkyStage: false,
  cooperativeAtmosphere: false,
  proPrimarySkyMiss: true,
  reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true,
  globalSupportStep: true,
  pointSampleFusion: true,
  globalRelief: true,
  worldGeometry: true,
  orbitalGeometry: true,
  maxSpheres: 32,
});

export const OPEN_RUNTIME_GATES = Object.freeze([
  ...COMPILE_OPEN_RUNTIME_GATES,
  'pin-authenticated full-frame Rocket HDR/display witnesses for 6cdc2ae7/53fae239',
  'same-RHI ABBAAB with live bank SHA auth under single-point-v3 (owner today forces point-pair-v3-v4)',
  'harness wiring of this adapter into rocket-rhi-frame-gpu.mjs (not present yet)',
]);

const check = (ok, message) => {
  if (!ok) throw new Error(message);
};
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

/**
 * Fail closed on wrong Direct feature options (incl. point-pair / wet / no-line).
 * Accepts full demand objects or partial overrides; missing keys must match exact profile.
 */
export function assertExactDirectFeatureOptions(options = {}) {
  check(options && typeof options === 'object' && !Array.isArray(options),
    'Exact Direct feature options object required');
  for (const [key, expected] of Object.entries(EXACT_DIRECT_FEATURE_OPTIONS)) {
    const actual = options[key];
    check(actual === expected,
      `Exact Direct feature option ${key}=${JSON.stringify(expected)} required (got ${JSON.stringify(actual)})`);
  }
  return Object.freeze({ ...EXACT_DIRECT_FEATURE_OPTIONS });
}

/** Require same pass/entry/bind/workload shape as compile-ab Direct Lighting A/B. */
export function assertExactDirectWorkloadProfile(profile = {}) {
  check(profile && typeof profile === 'object', 'Workload profile required');
  check(profile.passId === PASS_ID_REQUIRED,
    `passId must be ${PASS_ID_REQUIRED}`);
  check(profile.entryPoint === ENTRY_POINT_REQUIRED,
    `entryPoint must be ${ENTRY_POINT_REQUIRED}`);
  check(profile.bindGroupCount === EXACT_DIRECT_WORKLOAD_PROFILE.bindGroupCount,
    'Exact Direct Lighting bindGroups[3] required');
  if (profile.layoutKeys !== undefined) {
    check(Array.isArray(profile.layoutKeys)
      && profile.layoutKeys.length === EXACT_DIRECT_WORKLOAD_PROFILE.layoutKeys.length
      && profile.layoutKeys.every((k, i) => k === EXACT_DIRECT_WORKLOAD_PROFILE.layoutKeys[i]),
      'layoutKeys must be [scene, shade, transport-write]');
  }
  if (profile.controlStage !== undefined) {
    check(profile.controlStage === 'direct', 'controlStage must be direct for Direct pin runtime');
  }
  if (profile.engineRegistration !== undefined) {
    check(profile.engineRegistration === false, 'engineRegistration must stay false');
  }
  if (profile.demand !== undefined) assertExactDirectFeatureOptions(profile.demand);
  return Object.freeze({
    passId: PASS_ID_REQUIRED,
    entryPoint: ENTRY_POINT_REQUIRED,
    bindGroupCount: EXACT_DIRECT_WORKLOAD_PROFILE.bindGroupCount,
    layoutKeys: EXACT_DIRECT_WORKLOAD_PROFILE.layoutKeys,
    controlStage: 'direct',
    engineRegistration: false,
  });
}

/**
 * Resolve pinned Direct sources for harness injection.
 * Live generic SHA must match PINNED_GENERIC before candidate bytes are returned.
 */
export async function resolveExactPinnedDirectRuntimeSources({
  resolveSources = resolvePinnedDirectSources,
  assertPins = assertPinnedSources,
} = {}) {
  const resolved = await resolveSources();
  const liveGenericSha = sha256(resolved.genericSource);
  check(liveGenericSha === PINNED_GENERIC_SHA256,
    `single-point-v3 live generic SHA mismatch before candidate supply (got ${liveGenericSha})`);
  check(resolved.pins?.generic?.sha256 === PINNED_GENERIC_SHA256,
    'Pinned generic metadata disagrees with compile-ab pin');
  // Only after generic authentication may candidate bytes be admitted.
  const pins = assertPins({
    generic: { sha256: PINNED_GENERIC_SHA256, source: resolved.genericSource },
    candidate: { sha256: PINNED_CANDIDATE_SHA256, source: resolved.candidateSource },
  });
  check(sha256(resolved.candidateSource) === PINNED_CANDIDATE_SHA256,
    'candidate source bytes disagree with pin');
  assertExactDirectFeatureOptions(resolved.activeProfiles
    ? {
      ...EXACT_DIRECT_FEATURE_OPTIONS,
      reliefSourceCapability: resolved.activeProfiles.reliefSourceCapability,
      primaryWater: resolved.activeProfiles.primaryWater,
      lineLighting: resolved.activeProfiles.lineLighting,
      cloudTransport: resolved.activeProfiles.cloudTransport,
    }
    : EXACT_DIRECT_FEATURE_OPTIONS);
  return Object.freeze({
    admitted: true,
    runtimeExecuted: false,
    runtimePassClaimed: false,
    pins,
    genericSource: resolved.genericSource,
    candidateSource: resolved.candidateSource,
    activeProfiles: resolved.activeProfiles,
    passId: PASS_ID_REQUIRED,
    entryPoint: ENTRY_POINT_REQUIRED,
    reliefSourceCapability: RELIEF_CAPABILITY_REQUIRED,
  });
}

/**
 * Bundle pin-auth sources + compile-ab bind/entry profile for a future owner inject.
 * Never starts GPU work.
 */
export async function buildExactDirectRuntimeAdmission({
  resolveSources = resolveExactPinnedDirectRuntimeSources,
  loadBindGroups = loadDirectLightingBindGroups,
} = {}) {
  const [sources, bind] = await Promise.all([resolveSources(), loadBindGroups()]);
  assertExactDirectWorkloadProfile({
    passId: bind.passId,
    entryPoint: bind.entryPoint,
    bindGroupCount: bind.bindGroups.length,
    layoutKeys: EXACT_DIRECT_WORKLOAD_PROFILE.layoutKeys,
    controlStage: 'direct',
    engineRegistration: false,
    demand: EXACT_DIRECT_FEATURE_OPTIONS,
  });
  check(bind.passId === PASS_ID && bind.entryPoint === ENTRY_POINT, 'bind loader pass/entry drift');
  check(bind.contracts?.passLayouts?.direct === 'shade', 'Direct Lighting contract must stay shade');
  return Object.freeze({
    scope: SCOPE,
    admitted: true,
    runtimeExecuted: false,
    runtimePassClaimed: false,
    gpu: false,
    image: false,
    fps: null,
    pins: sources.pins,
    genericSource: sources.genericSource,
    candidateSource: sources.candidateSource,
    bindGroups: bind.bindGroups,
    contracts: bind.contracts,
    workload: EXACT_DIRECT_WORKLOAD_PROFILE,
    featureOptions: EXACT_DIRECT_FEATURE_OPTIONS,
    openRuntimeGates: OPEN_RUNTIME_GATES,
  });
}
