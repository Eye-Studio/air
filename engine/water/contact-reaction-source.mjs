/** Pure-source specialization: mass-scaled glass contact J/K export. Not RHI/GPU. */
const F32_MIN_NORMAL = '1.1754943508222875e-38';
const F32_MAX = '3.402823466e38';

/** Exact unique marker; reject changed/ambiguous/missing after inject. */
export const CONTACT_REACTION_SOURCE_MARKER = '// air-contact-reaction-export-v1';

function fail(reason) {
  throw new Error(`contact reaction export ${reason}`);
}

function countNeedle(source, needle) {
  if (typeof needle !== 'string' || !needle) fail('empty source anchor');
  let count = 0;
  let from = 0;
  while (true) {
    const at = source.indexOf(needle, from);
    if (at < 0) return count;
    count += 1;
    from = at + needle.length;
  }
}

function replaceCounted(source, needle, next, expected) {
  if (countNeedle(source, needle) !== expected) fail(`changed source anchor count ${expected}`);
  return source.split(needle).join(next);
}

function requireBase(source, kind) {
  if (typeof source !== 'string' || !source.trim()) fail('missing source');
  const next = source.replaceAll('\r\n', '\n');
  if (countNeedle(next, CONTACT_REACTION_SOURCE_MARKER) !== 0) fail('already specialized');
  if (countNeedle(next, '@group(0) @binding(8)') !== 0
    || countNeedle(next, 'contactReaction') !== 0
    || countNeedle(next, 'publishContactReaction') !== 0) {
    fail('ambiguous specialized residue');
  }
  if (kind === 'motion') {
    if (countNeedle(next, 'fn predictLiquid(') !== 1
      || countNeedle(next, 'fn commitMotion(') !== 1
      || countNeedle(next, 'var<uniform> motionParameters:') !== 1) {
      fail('motion base ABI');
    }
  } else if (kind === 'frame') {
    if (countNeedle(next, 'fn reconstructVelocity(') !== 1
      || countNeedle(next, 'fn prepareCorrection(') !== 1
      || countNeedle(next, 'var<uniform> frameParameters:') !== 1) {
      fail('frame base ABI');
    }
  } else fail('unknown kind');
  return next;
}

function assertMarker(source) {
  if (countNeedle(source, CONTACT_REACTION_SOURCE_MARKER) !== 1) fail('ambiguous marker');
}

const MOTION_LIMITS_NEEDLE =
  '  limits: vec4u, // particle count, contact work per particle, reserved, reserved';
const MOTION_LIMITS_NEXT =
  '  limits: vec4u, // particle count, contact work per particle, bitcast mass kg, mode0';

const MOTION_BINDING_NEEDLE =
  '@group(0) @binding(7) var<storage, read_write> publishedVelocities: array<vec4f>;';
const MOTION_BINDING_NEXT = `${MOTION_BINDING_NEEDLE}
${CONTACT_REACTION_SOURCE_MARKER}
@group(0) @binding(8) var<storage, read_write> contactReaction: array<vec4f>;`;

const MOTION_CAPACITY_NEEDLE = `fn motionCapacities() -> bool {
  let n = motionParameters.limits.x;
  return n <= 8192u && motionParameters.limits.y > 0u && motionParameters.limits.y <= 8192u
    && arrayLength(&motionStatus) >= 4u && arrayLength(&motionPositions) >= n
    && arrayLength(&motionVelocities) >= n && arrayLength(&motionCandidates) >= n
    && arrayLength(&velocityCandidates) >= n && arrayLength(&publishedPositions) >= n
    && arrayLength(&publishedVelocities) >= n;
}`;

const MOTION_CAPACITY_NEXT = `fn motionCapacities() -> bool {
  let n = motionParameters.limits.x;
  let contactMass = bitcast<f32>(motionParameters.limits.z);
  return n <= 8192u && motionParameters.limits.y > 0u && motionParameters.limits.y <= 8192u
    && motionParameters.limits.w == 0u
    && contactMass >= ${F32_MIN_NORMAL} && contactMass <= ${F32_MAX}
    && arrayLength(&motionStatus) >= 4u && arrayLength(&motionPositions) >= n
    && arrayLength(&motionVelocities) >= n && arrayLength(&motionCandidates) >= n
    && arrayLength(&velocityCandidates) >= n && arrayLength(&publishedPositions) >= n
    && arrayLength(&publishedVelocities) >= n
    && arrayLength(&contactReaction) >= (n * 2u);
}`;

const MOTION_ACCUM_NEEDLE = `  if (result.ok == 0u || !motionFinite(result.position) || !motionFinite(result.velocity)) {
    atomicOr(&motionStatus[0], 1u); atomicAdd(&motionStatus[2], 1u); return;
  }
  motionCandidates[i] = vec4f(result.position, motionPositions[i].w);
  velocityCandidates[i] = vec4f(result.velocity, motionVelocities[i].w);
}`;

const MOTION_ACCUM_NEXT = `  if (result.ok == 0u || !motionFinite(result.position) || !motionFinite(result.velocity)) {
    atomicOr(&motionStatus[0], 1u); atomicAdd(&motionStatus[2], 1u); return;
  }
  if (!motionFinite(result.reactionDeltaVelocity) || !motionFinite(result.reactionMoment)) {
    atomicOr(&motionStatus[0], 1u); return;
  }
  let contactMass = bitcast<f32>(motionParameters.limits.z);
  let contactJ = contactMass * result.reactionDeltaVelocity;
  let contactK = contactMass * result.reactionMoment;
  let reactionBase = i * 2u;
  let priorJ = contactReaction[reactionBase];
  let priorK = contactReaction[reactionBase + 1u];
  if (!motionFinite(priorJ.xyz) || !motionFinite(priorK.xyz)
    || priorJ.w != 0.0 || priorK.w != 0.0) {
    atomicOr(&motionStatus[0], 1u); return;
  }
  let sumJ = vec4f(priorJ.xyz + contactJ, 0.0);
  let sumK = vec4f(priorK.xyz + contactK, 0.0);
  if (!motionFinite(sumJ.xyz) || !motionFinite(sumK.xyz)) {
    atomicOr(&motionStatus[0], 1u); return;
  }
  contactReaction[reactionBase] = sumJ;
  contactReaction[reactionBase + 1u] = sumK;
  motionCandidates[i] = vec4f(result.position, motionPositions[i].w);
  velocityCandidates[i] = vec4f(result.velocity, motionVelocities[i].w);
}`;

const MOTION_PUBLISH_NEEDLE = `  publishedPositions[i] = motionCandidates[i];
  publishedVelocities[i] = velocityCandidates[i];
}
`;

const MOTION_PUBLISH_NEXT = `  publishedPositions[i] = motionCandidates[i];
  publishedVelocities[i] = velocityCandidates[i];
}
@compute @workgroup_size(64)
fn publishContactReaction(@builtin(global_invocation_id) id: vec3u) {
  // Host: after validateRootPublication + publishRoot only. Bind motionStatus to the
  // ROOT status slice and publishedPositions to a >=2*n reaction record buffer.
  // Capacity/mass/mode were accepted before root publication; never set sticky
  // failure here and never publish nonzero records for a failed root.
  let i = id.x;
  let n = motionParameters.limits.x;
  if (i >= n) { return; }
  let reactionBase = i * 2u;
  let rootFailed = atomicLoad(&motionStatus[0]) != 0u;
  let sized = reactionBase + 1u < arrayLength(&contactReaction)
    && reactionBase + 1u < arrayLength(&publishedPositions);
  if (rootFailed || !sized) {
    if (reactionBase < arrayLength(&publishedPositions)) {
      publishedPositions[reactionBase] = vec4f(0.0);
    }
    if (reactionBase + 1u < arrayLength(&publishedPositions)) {
      publishedPositions[reactionBase + 1u] = vec4f(0.0);
    }
    return;
  }
  publishedPositions[reactionBase] = contactReaction[reactionBase];
  publishedPositions[reactionBase + 1u] = contactReaction[reactionBase + 1u];
}
`;

export const CONTACT_REACTION_MOTION_ANCHORS = Object.freeze([
  Object.freeze({ id: 'limits', count: 1, needle: MOTION_LIMITS_NEEDLE, next: MOTION_LIMITS_NEXT }),
  Object.freeze({ id: 'binding8', count: 1, needle: MOTION_BINDING_NEEDLE, next: MOTION_BINDING_NEXT }),
  Object.freeze({ id: 'capacity', count: 1, needle: MOTION_CAPACITY_NEEDLE, next: MOTION_CAPACITY_NEXT }),
  Object.freeze({ id: 'accumulate', count: 1, needle: MOTION_ACCUM_NEEDLE, next: MOTION_ACCUM_NEXT }),
  Object.freeze({ id: 'publish', count: 1, needle: MOTION_PUBLISH_NEEDLE, next: MOTION_PUBLISH_NEXT }),
]);

const FRAME_LIMITS_NEEDLE = '  limits: vec4u,';
const FRAME_LIMITS_NEXT =
  '  limits: vec4u, // particle count, reserved, bitcast mass kg, mode0';

const FRAME_BINDING_NEEDLE =
  '@group(0) @binding(7) var<storage, read_write> outputVelocities: array<vec4f>;';
const FRAME_BINDING_NEXT = `${FRAME_BINDING_NEEDLE}
${CONTACT_REACTION_SOURCE_MARKER}
@group(0) @binding(8) var<storage, read_write> contactReaction: array<vec4f>;`;

const FRAME_CAPACITY_NEEDLE = `fn frameCapacityValid() -> bool {
  let n = frameParameters.limits.x;
  return n <= 8192u && arrayLength(&frameStatus) >= 132u
    && arrayLength(&framePositions) >= n && arrayLength(&frameVelocities) >= n
    && arrayLength(&trialPositions) >= n && arrayLength(&trialVelocities) >= n
    && arrayLength(&outputPositions) >= n && arrayLength(&outputVelocities) >= n;
}`;

const FRAME_CAPACITY_NEXT = `fn frameCapacityValid() -> bool {
  let n = frameParameters.limits.x;
  let contactMass = bitcast<f32>(frameParameters.limits.z);
  return n <= 8192u && arrayLength(&frameStatus) >= 132u
    && frameParameters.limits.w == 0u
    && contactMass >= ${F32_MIN_NORMAL} && contactMass <= ${F32_MAX}
    && arrayLength(&framePositions) >= n && arrayLength(&frameVelocities) >= n
    && arrayLength(&trialPositions) >= n && arrayLength(&trialVelocities) >= n
    && arrayLength(&outputPositions) >= n && arrayLength(&outputVelocities) >= n
    && arrayLength(&contactReaction) >= (n * 2u);
}`;

const FRAME_ACCUM_NEEDLE = `  let result = liquidWorldProjectFinalVelocity(trialPositions[i].xyz, velocity, derived,
    glassParseDims(frameParameters.dimensions), frameParameters.particle.x,
    frameParameters.particle.y, 0u, floor);
  if (result.ok == 0u || !glassFiniteVec3(result.velocity)) { frameFailure(); return; }
  trialVelocities[i] = vec4f(result.velocity, frameVelocities[i].w);
}`;

const FRAME_ACCUM_NEXT = `  let result = liquidWorldProjectFinalVelocity(trialPositions[i].xyz, velocity, derived,
    glassParseDims(frameParameters.dimensions), frameParameters.particle.x,
    frameParameters.particle.y, 0u, floor);
  if (result.ok == 0u || !glassFiniteVec3(result.velocity)) { frameFailure(); return; }
  if (!glassFiniteVec3(result.reactionDeltaVelocity) || !glassFiniteVec3(result.reactionMoment)) {
    frameFailure(); return;
  }
  let contactMass = bitcast<f32>(frameParameters.limits.z);
  let contactJ = contactMass * result.reactionDeltaVelocity;
  let contactK = contactMass * result.reactionMoment;
  let reactionBase = i * 2u;
  let priorJ = contactReaction[reactionBase];
  let priorK = contactReaction[reactionBase + 1u];
  if (!glassFiniteVec3(priorJ.xyz) || !glassFiniteVec3(priorK.xyz)
    || priorJ.w != 0.0 || priorK.w != 0.0) {
    frameFailure(); return;
  }
  let sumJ = vec4f(priorJ.xyz + contactJ, 0.0);
  let sumK = vec4f(priorK.xyz + contactK, 0.0);
  if (!glassFiniteVec3(sumJ.xyz) || !glassFiniteVec3(sumK.xyz)) {
    frameFailure(); return;
  }
  contactReaction[reactionBase] = sumJ;
  contactReaction[reactionBase + 1u] = sumK;
  trialVelocities[i] = vec4f(result.velocity, frameVelocities[i].w);
}`;

export const CONTACT_REACTION_FRAME_ANCHORS = Object.freeze([
  Object.freeze({ id: 'limits', count: 1, needle: FRAME_LIMITS_NEEDLE, next: FRAME_LIMITS_NEXT }),
  Object.freeze({ id: 'binding8', count: 1, needle: FRAME_BINDING_NEEDLE, next: FRAME_BINDING_NEXT }),
  Object.freeze({ id: 'capacity', count: 1, needle: FRAME_CAPACITY_NEEDLE, next: FRAME_CAPACITY_NEXT }),
  Object.freeze({ id: 'accumulate', count: 1, needle: FRAME_ACCUM_NEEDLE, next: FRAME_ACCUM_NEXT }),
]);

function assertMotionSpecialized(source) {
  assertMarker(source);
  if (countNeedle(source, '@group(0) @binding(8) var<storage, read_write> contactReaction: array<vec4f>;') !== 1)
    fail('motion binding8');
  if (countNeedle(source, 'fn publishContactReaction(') !== 1) fail('publish entry');
  if (countNeedle(source, 'fn predictLiquid(') !== 1 || countNeedle(source, 'fn commitMotion(') !== 1)
    fail('motion entries');
  if (countNeedle(source, 'contactMass * result.reactionDeltaVelocity') !== 1) fail('motion J');
  if (countNeedle(source, 'arrayLength(&contactReaction) >= (n * 2u)') !== 1) fail('motion capacity');
  if (source.indexOf('fn prepareCorrection(') >= 0) fail('motion must not contain prepareCorrection');
  for (let b = 0; b <= 7; b++) {
    if (countNeedle(source, `@group(0) @binding(${b})`) !== 1) fail(`motion base binding ${b}`);
  }
}

function assertFrameSpecialized(source) {
  assertMarker(source);
  if (countNeedle(source, '@group(0) @binding(8) var<storage, read_write> contactReaction: array<vec4f>;') !== 1)
    fail('frame binding8');
  if (countNeedle(source, 'fn publishContactReaction(') !== 0) fail('frame must not publish');
  if (countNeedle(source, 'fn reconstructVelocity(') !== 1
    || countNeedle(source, 'fn prepareCorrection(') !== 1) fail('frame entries');
  if (countNeedle(source, 'contactMass * result.reactionDeltaVelocity') !== 1) fail('frame J');
  if (countNeedle(source, 'arrayLength(&contactReaction) >= (n * 2u)') !== 1) fail('frame capacity');
  const prepStart = source.indexOf('fn prepareCorrection(');
  const prepEnd = source.indexOf('\n@compute', prepStart + 1);
  const prepBody = source.slice(prepStart, prepEnd < 0 ? source.length : prepEnd);
  if (prepBody.includes('contactReaction')) fail('density pseudo-time instrumented');
  for (let b = 0; b <= 7; b++) {
    if (countNeedle(source, `@group(0) @binding(${b})`) !== 1) fail(`frame base binding ${b}`);
  }
}

/** Specialize liquid-motion.wgsl: binding8 accumulate in predictLiquid + publishContactReaction. */
export function specializeContactMotion(motion) {
  let next = requireBase(motion, 'motion');
  for (const anchor of CONTACT_REACTION_MOTION_ANCHORS) {
    next = replaceCounted(next, anchor.needle, anchor.next, anchor.count);
  }
  assertMotionSpecialized(next);
  return next;
}

/** Specialize liquid-frame.wgsl: binding8 accumulate after terminal projection only. */
export function specializeContactFrame(frame) {
  let next = requireBase(frame, 'frame');
  for (const anchor of CONTACT_REACTION_FRAME_ANCHORS) {
    next = replaceCounted(next, anchor.needle, anchor.next, anchor.count);
  }
  assertFrameSpecialized(next);
  return next;
}
