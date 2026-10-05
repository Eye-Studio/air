/** Pure-source specialization: density-constraint blocked displacement reaction. Not RHI/GPU. */
import {
  CONTACT_REACTION_SOURCE_MARKER,
  specializeContactMotion,
} from './contact-reaction-source.mjs';

/** Exact unique marker; reject changed/ambiguous/missing after inject. */
export const DENSITY_CONTACT_SOURCE_MARKER = '// air-density-contact-reaction-v1';

const ASSEMBLY_BANNER = `// Static density CCD only: caller uses dt=1, gravity0, current pose frozen.
// limits.z bitcast coefficient is mass/physicalDt (not raw mass; not continuum pressure).
// Accumulates oppositeDeltaVPseudo*(1-tau); host J=(mass/dtPhys)*sum(...), K at fixed origin.
`;

function fail(reason) {
  throw new Error(`density contact reaction ${reason}`);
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

function requireContactBase(source) {
  if (typeof source !== 'string' || !source.trim()) fail('missing source');
  const next = source.replaceAll('\r\n', '\n');
  if (countNeedle(next, DENSITY_CONTACT_SOURCE_MARKER) !== 0) fail('already specialized');
  if (countNeedle(next, CONTACT_REACTION_SOURCE_MARKER) !== 0) fail('already specialized');
  if (countNeedle(next, 'inward * remaining * (1.0 - hit.fraction)') !== 0
    || countNeedle(next, 'inward * dt * (1.0 - t0)') !== 0
    || countNeedle(next, 'inward * dt * (1.0 - absFraction)') !== 0
    || countNeedle(next, 'Density weight tau=1') !== 0
    || countNeedle(next, '@group(0) @binding(8)') !== 0
    || countNeedle(next, 'contactReaction') !== 0) {
    fail('ambiguous specialized residue');
  }
  if (countNeedle(next, 'fn glassReactionFromInward(') !== 1
    || countNeedle(next, 'fn resolveGlassContact(') !== 1
    || countNeedle(next, 'fn resolveLiquidWorldContact(') !== 1) {
    fail('contact base ABI');
  }
  return next;
}

function assertDensityContactSpecialized(source) {
  if (countNeedle(source, DENSITY_CONTACT_SOURCE_MARKER) !== 1) fail('ambiguous marker');
  if (countNeedle(source, 'inward * remaining * (1.0 - hit.fraction)') !== 1) fail('translate weight');
  if (countNeedle(source, 'inward * dt * (1.0 - t0)') !== 1) fail('near-wall weight');
  if (countNeedle(source, 'inward * dt * (1.0 - absFraction)') !== 1) fail('hit weight');
  if (countNeedle(source, 'Density weight tau=1') !== 2) fail('terminal zero');
  if (countNeedle(source, 'glassReactionFromInward(reaction, inward, wall.normal') !== 0
    || countNeedle(source, 'glassReactionFromInward(reaction, inward, bottom.normal') !== 0) {
    fail('terminal must not weight raw inward');
  }
  // Translating HIT + floor ApplyFloorContact both use n*inward; both must stay raw.
  if (countNeedle(source, 'v = v - n * inward;') !== 2) fail('n*inward velocity kill');
  if (countNeedle(source, 'v = v - frame.normal * inward;') !== 2) fail('remaining-time velocity kill');
  if (countNeedle(source, 'finalVelocity = finalVelocity - wall.normal * inward;') !== 1) {
    fail('terminal wall velocity');
  }
  if (countNeedle(source, 'finalVelocity = finalVelocity - bottom.normal * inward;') !== 1) {
    fail('terminal bottom velocity');
  }
  if (countNeedle(source, '// Floor manifold velocity corrections are excluded from glass reaction.') !== 1) {
    fail('floor exclusion');
  }
  if (countNeedle(source, 'if (inward < 0.0) { finalVelocity = finalVelocity - floorN * inward; }') !== 1) {
    fail('floor velocity only');
  }
}

const TRANSLATE_NEEDLE =
  '      reaction = glassReactionFromInward(reaction, inward, n, surfaceSolver);';
const TRANSLATE_NEXT =
  '      reaction = glassReactionFromInward(reaction, inward * remaining * (1.0 - hit.fraction), n, surfaceSolver);';

const NEAR_WALL_NEEDLE = `      let bv = glassBoundaryVelocityAt(
        poseStart.position, derived.linearVelocity, derived.angularVelocity, frame.surfacePoint);
      let inward = dot(v - bv, frame.normal);
      if (inward < 0.0) {
        reaction = glassReactionFromInward(reaction, inward, frame.normal, frame.surfacePoint);`;
const NEAR_WALL_NEXT = `      let bv = glassBoundaryVelocityAt(
        poseStart.position, derived.linearVelocity, derived.angularVelocity, frame.surfacePoint);
      let inward = dot(v - bv, frame.normal);
      if (inward < 0.0) {
        reaction = glassReactionFromInward(reaction, inward * dt * (1.0 - t0), frame.normal, frame.surfacePoint);`;

const HIT_NEEDLE = `    let bv = glassBoundaryVelocityAt(
      impactPose.position, derived.linearVelocity, derived.angularVelocity, frame.surfacePoint);
    let inward = dot(v - bv, frame.normal);
    if (inward < 0.0) {
      reaction = glassReactionFromInward(reaction, inward, frame.normal, frame.surfacePoint);`;
const HIT_NEXT = `    let bv = glassBoundaryVelocityAt(
      impactPose.position, derived.linearVelocity, derived.angularVelocity, frame.surfacePoint);
    let inward = dot(v - bv, frame.normal);
    if (inward < 0.0) {
      reaction = glassReactionFromInward(reaction, inward * dt * (1.0 - absFraction), frame.normal, frame.surfacePoint);`;

const TERMINAL_WALL_NEEDLE = `    if (wallActive) {
      let inward = dot(finalVelocity - wallVelocity, wall.normal);
      if (inward < 0.0) {
        reaction = glassReactionFromInward(reaction, inward, wall.normal, wall.surfacePoint);
        if (!reaction.ok) { return glassFail(position, velocity, work); }
        finalVelocity = finalVelocity - wall.normal * inward;
      }
    }`;
const TERMINAL_WALL_NEXT = `    if (wallActive) {
      let inward = dot(finalVelocity - wallVelocity, wall.normal);
      if (inward < 0.0) {
        // Density weight tau=1: terminal projection adds zero impulse; velocity only.
        finalVelocity = finalVelocity - wall.normal * inward;
      }
    }`;

const TERMINAL_BOTTOM_NEEDLE = `    if (bottomActive) {
      let inward = dot(finalVelocity - bottomVelocity, bottom.normal);
      if (inward < 0.0) {
        reaction = glassReactionFromInward(reaction, inward, bottom.normal, bottom.surfacePoint);
        if (!reaction.ok) { return glassFail(position, velocity, work); }
        finalVelocity = finalVelocity - bottom.normal * inward;
      }
    }`;
const TERMINAL_BOTTOM_NEXT = `    if (bottomActive) {
      let inward = dot(finalVelocity - bottomVelocity, bottom.normal);
      if (inward < 0.0) {
        // Density weight tau=1: terminal projection adds zero impulse; velocity only.
        finalVelocity = finalVelocity - bottom.normal * inward;
      }
    }`;

export const DENSITY_CONTACT_HELPER_ANCHORS = Object.freeze([
  Object.freeze({ id: 'translate', count: 1, needle: TRANSLATE_NEEDLE, next: TRANSLATE_NEXT }),
  Object.freeze({ id: 'nearWall', count: 1, needle: NEAR_WALL_NEEDLE, next: NEAR_WALL_NEXT }),
  Object.freeze({ id: 'hit', count: 1, needle: HIT_NEEDLE, next: HIT_NEXT }),
  Object.freeze({ id: 'terminalWall', count: 1, needle: TERMINAL_WALL_NEEDLE, next: TERMINAL_WALL_NEXT }),
  Object.freeze({ id: 'terminalBottom', count: 1, needle: TERMINAL_BOTTOM_NEEDLE, next: TERMINAL_BOTTOM_NEXT }),
]);

/** Specialize liquid-glass-contact.wgsl event impulse weights; velocity kills unchanged. */
export function specializeDensityContactHelper(contact) {
  let next = requireContactBase(contact);
  for (const anchor of DENSITY_CONTACT_HELPER_ANCHORS) {
    next = replaceCounted(next, anchor.needle, anchor.next, anchor.count);
  }
  // Marker once at file head (after specialization, before assembly banner reuse).
  next = `${DENSITY_CONTACT_SOURCE_MARKER}\n${next}`;
  assertDensityContactSpecialized(next);
  return next;
}

/**
 * Concatenate density-weighted contact helper + contact-export motion specialization.
 * Binding/parameter ABI remains contact export; no duplicate accumulate algorithm.
 */
export function assembleDensityContactReaction(contactSource, motionSource) {
  const contact = specializeDensityContactHelper(contactSource);
  const motion = specializeContactMotion(motionSource);
  if (!contact.startsWith(`${DENSITY_CONTACT_SOURCE_MARKER}\n`)) fail('marker head');
  const assembled =
    `${DENSITY_CONTACT_SOURCE_MARKER}\n${ASSEMBLY_BANNER}${contact.slice(DENSITY_CONTACT_SOURCE_MARKER.length + 1)}\n${motion}`;
  if (countNeedle(assembled, DENSITY_CONTACT_SOURCE_MARKER) !== 1) fail('ambiguous marker');
  if (countNeedle(assembled, CONTACT_REACTION_SOURCE_MARKER) !== 1) fail('motion marker');
  if (countNeedle(assembled, '@group(0) @binding(8) var<storage, read_write> contactReaction: array<vec4f>;') !== 1) {
    fail('binding8');
  }
  return assembled;
}
