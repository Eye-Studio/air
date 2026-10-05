import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const contactPath = new URL('../shaders/compute/liquid-glass-contact.wgsl', import.meta.url);
const contact = fs.readFileSync(contactPath, 'utf8').replaceAll('\r\n', '\n');

function structBody(name) {
  const match = contact.match(new RegExp(`struct ${name} \\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `missing struct ${name}`);
  return match[1];
}

function fnBody(name) {
  const start = contact.indexOf(`fn ${name}(`);
  assert.ok(start >= 0, `missing fn ${name}`);
  let i = contact.indexOf('{', start);
  assert.ok(i >= 0);
  let depth = 0;
  for (; i < contact.length; i++) {
    const ch = contact[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return contact.slice(start, i + 1);
    }
  }
  assert.fail(`unclosed fn ${name}`);
}

test('GlassContactResult and GlassResolveState expose reaction fields after work', () => {
  for (const name of ['GlassContactResult', 'GlassResolveState']) {
    const body = structBody(name);
    assert.match(body, /ok:\s*u32/);
    assert.match(body, /work:\s*u32/);
    assert.match(body, /reactionDeltaVelocity:\s*vec3f/);
    assert.match(body, /reactionMoment:\s*vec3f/);
    assert.ok(body.indexOf('work:') < body.indexOf('reactionDeltaVelocity:'));
    assert.ok(body.indexOf('reactionDeltaVelocity:') < body.indexOf('reactionMoment:'));
  }
});

test('analytic radial precision excludes unused height and unsafe shortcuts fall back', () => {
  const precision = contact.slice(contact.indexOf('var maxCoord ='),
    contact.indexOf('let radialTravel =', contact.indexOf('var maxCoord =')));
  assert.match(precision, /dims\.outerR \+ radius/);
  assert.match(precision, /if \(innerCavity && e\.y < p\.y\)/);
  assert.match(precision, /maxCoord \* GLASS_EPS \* 16\.0 <= tolerance/);
  assert.doesNotMatch(precision, /dims\.height|return GlassSweepResult/);
  const eps = 2 ** -23;
  assert.ok(Math.fround(Math.fround(.12 * eps) * 16) > Math.fround(1e-7));
  assert.ok(Math.fround(Math.fround(.044 * eps) * 16) < Math.fround(1e-7));
});

test('public contact entrypoints keep argument arity; result carries reaction', () => {
  assert.match(contact,
    /fn resolveGlassContact\(\s*start: vec3f,\s*velocity: vec3f,\s*dt: f32,\s*radius: f32,\s*motion: GlassMotion,\s*tolerance: f32,\s*maxWork: u32,\s*\) -> GlassContactResult/);
  assert.match(contact,
    /fn resolveLiquidWorldContact\(\s*start: vec3f,\s*velocity: vec3f,\s*dt: f32,\s*radius: f32,\s*motion: GlassMotion,\s*tolerance: f32,\s*maxWork: u32,\s*floor: vec2f,\s*\) -> GlassContactResult/);
  assert.match(contact,
    /fn liquidWorldProjectFinalVelocity\(position: vec3f, velocity: vec3f,\s*derived: GlassMotionDerived, dims: GlassDims, radius: f32, tolerance: f32,\s*work: u32, floor: vec2f\) -> GlassContactResult/);
  assert.match(contact, /liquidWorldProjectFinalVelocityWithReaction/);
});

test('failure helpers zero reaction; success paths require finite aggregates', () => {
  const fail = fnBody('glassFail');
  assert.match(fail, /vec3f\(0\.0\),\s*vec3f\(0\.0\)/);
  assert.match(fail, /never leak partial reaction/);
  const resolveFail = fnBody('glassResolveFail');
  assert.match(resolveFail, /vec3f\(0\.0\),\s*vec3f\(0\.0\)/);
  const resolveOk = fnBody('glassResolveOk');
  assert.match(resolveOk, /!reaction\.ok/);
  assert.match(resolveOk, /glassResolveFail/);
  assert.equal((contact.match(/var<private>/g) || []).length, 0);
});

test('reaction accumulate uses per-event cross(surface, oppositeDv) with overflow fail', () => {
  const add = fnBody('glassReactionAdd');
  assert.match(add, /cross\(surfacePoint, oppositeDv\)/);
  assert.match(add, /prior\.deltaVelocity \+ oppositeDv/);
  assert.match(add, /prior\.moment \+ momentDelta/);
  assert.match(add, /!glassFiniteVec3\(nextDelta\) \|\| !glassFiniteVec3\(nextMoment\)/);
  const fromInward = fnBody('glassReactionFromInward');
  assert.match(fromInward, /!\(inward < 0\.0\)/);
  assert.match(fromInward, /normal \* inward/);
  assert.doesNotMatch(fromInward, /dt/);
  assert.doesNotMatch(contact, /cross\([^)]*reactionDeltaVelocity/);
});

test('translating inward hits reconstruct solver-frame surface at elapsed center', () => {
  const body = fnBody('glassResolveTranslating');
  assert.match(body, /elapsed = \(dt - remaining\) \+ remaining \* hit\.fraction/);
  assert.match(body, /center = derived\.c0 \+ carry \* elapsed/);
  assert.match(body, /surfaceRel = hit\.position - n \* distance/);
  assert.match(body, /surfaceSolver = center \+ surfaceRel/);
  assert.match(body, /glassReactionFromInward\(reaction, inward, n, surfaceSolver\)/);
  assert.match(body, /glassFinishTranslating\([\s\S]*reaction\)/);
});

test('remaining-time and manifold record glass inward only; floor excluded', () => {
  const remaining = fnBody('glassResolveRemainingTime');
  assert.match(remaining, /glassReactionFromInward\(reaction, inward, frame\.normal, frame\.surfacePoint\)/);
  assert.match(remaining, /Floor corrections are excluded from glass reaction aggregates/);
  assert.ok((remaining.match(/glassApplyFloorContact/g) || []).length >= 3);
  assert.doesNotMatch(remaining, /glassReactionFromInward\([^;]*floorN/);
  const project = fnBody('liquidWorldProjectFinalVelocityWithReaction');
  assert.match(project, /glassReactionFromInward\(reaction, inward, wall\.normal, wall\.surfacePoint\)/);
  assert.match(project, /glassReactionFromInward\(reaction, inward, bottom\.normal, bottom\.surfacePoint\)/);
  assert.match(project, /Floor manifold velocity corrections are excluded from glass reaction/);
  assert.doesNotMatch(project, /glassReactionFromInward\([^;]*floorN/);
  assert.match(project, /if \(floorActive\) \{\s*let inward = dot\(finalVelocity - floorVelocity, floorN\);\s*\/\/ Floor manifold/);
  const wrapper = fnBody('liquidWorldProjectFinalVelocity');
  assert.match(wrapper, /vec3f\(0\.0\),\s*vec3f\(0\.0\)/);
});

test('resolve entrypoints propagate state reaction into projection or zero on fail', () => {
  const glass = fnBody('resolveGlassContact');
  assert.match(glass, /state\.reactionDeltaVelocity, state\.reactionMoment/);
  assert.match(glass, /liquidWorldProjectFinalVelocityWithReaction/);
  assert.match(glass, /if \(projected\.ok == 0u\) \{ return glassFail\(start, velocity, state\.work\); \}/);
  const world = fnBody('resolveLiquidWorldContact');
  assert.match(world, /state\.reactionDeltaVelocity, state\.reactionMoment/);
  assert.match(world, /liquidWorldProjectFinalVelocityWithReaction/);
});
