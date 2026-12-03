import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  fieldAt, pourIntent, pourDenseAbQueries, enableFloorWallDragWitness, FLOOR_WALL_DRAG_PER_S,
} from './glass-pour-gpu.mjs';
import {
  FLOOR_WALL_DRAG_ANCHOR, resolveFloorWallDragAdmission, validateFloorWallDragRate,
  applyFloorWallDragReference, applyFloorWallDragLegacyFail, FLOOR_WALL_DRAG_MAX_PER_S,
  applyFloorWallDragFrameSource,
} from '../engine/water/liquid-floor-wall-drag.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
const frameSource = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)),
  '../shaders/compute/liquid-frame.wgsl'), 'utf8');

test('pour trajectory lifts, rotates a quarter turn and settles without reducing solver steps', () => {
  assert.equal(pourIntent(0).linearVelocity.y, .12);
  assert.equal(pourIntent(.75).angularVelocity.z * 2, -Math.PI / 2);
  assert.deepEqual(pourIntent(2.75), {});
});

test('diagnostic field interpolation includes the last boundary and rejects points outside', () => {
  const field = new Float32Array(64);
  field.set([1, 1, 2, 2, 2, .5]); field.set([1, 1, 1], 12);
  for (let i = 0; i < 8; i++) field[32 + i * 4] = i % 2;
  assert.equal(fieldAt(field, [.25, .4, .7]), .25);
  assert.equal(fieldAt(field, [1, 1, 1]), 1);
  assert.equal(fieldAt(field, [-.1, .4, .7]), 0);
});

test('dense pour A/B browser queries are fixed at 240 frames', () => {
  const queries = pourDenseAbQueries();
  assert.equal(queries.frames, 240);
  assert.match(queries.controlA, /glassFloorWallDrag=0$/);
  assert.match(queries.candidateB, /glassFloorWallDrag=1$/);
});

test('floor wall drag admission promotes dense default and preserves sparse opt-in', () => {
  assert.equal(resolveFloorWallDragAdmission(new URLSearchParams('')), FLOOR_WALL_DRAG_PER_S);
  assert.equal(resolveFloorWallDragAdmission(new URLSearchParams('glassFloorWallDrag=0')), 0);
  assert.equal(resolveFloorWallDragAdmission(new URLSearchParams('glassFloorWallDrag=1')), FLOOR_WALL_DRAG_PER_S);
  assert.equal(resolveFloorWallDragAdmission(new URLSearchParams('glassFloorWallDrag=2')), 0);
  const sparse = { sparseSurface: true };
  assert.equal(resolveFloorWallDragAdmission(new URLSearchParams(''), sparse), 0);
  assert.equal(resolveFloorWallDragAdmission(new URLSearchParams('glassFloorWallDrag=1'), sparse), FLOOR_WALL_DRAG_PER_S);
  assert.equal(resolveFloorWallDragAdmission(new URLSearchParams('glassFloorWallDrag=0'), sparse), 0);
});

test('floor wall drag rate validation rejects non-finite or oversized values', () => {
  assert.equal(validateFloorWallDragRate(0), 0);
  assert.throws(() => validateFloorWallDragRate(-1), /finite nonnegative/);
  assert.throws(() => validateFloorWallDragRate(NaN), /finite nonnegative/);
  assert.throws(() => validateFloorWallDragRate(FLOOR_WALL_DRAG_MAX_PER_S + 1), /bound/);
});

test('glass scene documents shader off, dense browser default and authored opt-in rate', () => {
  const scene = createGlassLiquidScene();
  assert.equal(scene.floorWallDrag.defaultPerS, 0);
  assert.equal(scene.floorWallDrag.denseBrowserDefaultPerS, FLOOR_WALL_DRAG_PER_S);
  assert.equal(scene.floorWallDrag.authoredOptInPerS, FLOOR_WALL_DRAG_PER_S);
});

test('runtime frame admission patches the anchor exactly once on raw WGSL', () => {
  const patched = applyFloorWallDragFrameSource(frameSource, FLOOR_WALL_DRAG_PER_S);
  assert.match(patched, new RegExp(`const LIQUID_FLOOR_WALL_DRAG_PER_S: f32 = ${FLOOR_WALL_DRAG_PER_S};`));
  assert.equal(patched.split(FLOOR_WALL_DRAG_ANCHOR).length, 1);
  assert.throws(() => applyFloorWallDragFrameSource('// no anchor', 12), /anchor changed/);
});

test('floor wall drag QA transform is identity when rate is zero (negative control)', () => {
  assert.equal(enableFloorWallDragWitness(frameSource, { rate: 0 }), frameSource);
  assert.match(frameSource, /fn liquidFrameApplyAdmissibleFloorWallDrag/);
  assert.match(frameSource, /liquidWorldProjectFinalVelocity/);
});

test('floor wall drag QA transform enables only the anchored rate constant', () => {
  const enabled = enableFloorWallDragWitness(frameSource);
  assert.equal(enabled.split('const LIQUID_FLOOR_WALL_DRAG_PER_S: f32 = 0.0;').length, 1);
  assert.match(enabled, new RegExp(`const LIQUID_FLOOR_WALL_DRAG_PER_S: f32 = ${FLOOR_WALL_DRAG_PER_S};`));
  assert.equal(enabled.replace(`const LIQUID_FLOOR_WALL_DRAG_PER_S: f32 = ${FLOOR_WALL_DRAG_PER_S};`, FLOOR_WALL_DRAG_ANCHOR),
    enableFloorWallDragWitness(frameSource, { rate: 0 }));
});

test('CPU floor wall drag dampens tangential motion and preserves floor normal', () => {
  const velocity = { x: 0.5, y: 0, z: -0.3 };
  const dt = 0.025 / 3;
  const out = applyFloorWallDragReference({
    position: { x: 0, y: 0.001, z: 0 }, velocity, dt,
    floorEnabled: true, floorClearance: 0, rate: FLOOR_WALL_DRAG_PER_S,
  });
  assert.equal(out.ok, true);
  assert.equal(out.velocity.y, velocity.y);
  const tangentialBefore = Math.hypot(velocity.x, velocity.z);
  const tangentialAfter = Math.hypot(out.velocity.x, out.velocity.z);
  assert.ok(tangentialAfter < tangentialBefore);
});

test('CPU floor wall drag is inactive without admissible floor contact or positive rate', () => {
  const velocity = { x: 0.4, y: 0, z: 0.4 };
  const inactive = applyFloorWallDragReference({
    position: { x: 0, y: 0.01, z: 0 }, velocity, dt: 0.01,
    floorEnabled: true, floorClearance: 1e-3, rate: FLOOR_WALL_DRAG_PER_S, tolerance: 1e-6,
  });
  assert.deepEqual(inactive.velocity, velocity);
  assert.deepEqual(applyFloorWallDragReference({
    position: { x: 0, y: 0.001, z: 0 }, velocity, dt: 0.01,
    floorEnabled: false, floorClearance: 0, rate: FLOOR_WALL_DRAG_PER_S,
  }).velocity, velocity);
  assert.deepEqual(applyFloorWallDragReference({
    position: { x: 0, y: 0.001, z: 0 }, velocity, dt: 0, floorEnabled: true, floorClearance: 0, rate: FLOOR_WALL_DRAG_PER_S,
  }).velocity, velocity);
});

test('CPU floor wall drag rejects overlap outside admissible clearance band', () => {
  const broken = applyFloorWallDragReference({
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0.5, y: 0, z: 0.5 }, dt: 0.01,
    floorEnabled: true, floorClearance: 0, rate: FLOOR_WALL_DRAG_PER_S,
    floorHeight: 0, radius: 0.01, tolerance: 1e-6,
  });
  assert.equal(broken.ok, false);
});

test('CPU floor wall drag preserves projected velocity under moving wall when full damp is inward', () => {
  const dt = 0.025 / 3;
  const velocity = { x: -0.3005, y: 0, z: 0.5 };
  const shared = {
    position: { x: 0, y: 0.001, z: 0 }, velocity, dt,
    floorEnabled: true, floorClearance: 0, rate: FLOOR_WALL_DRAG_PER_S,
    wallActive: true, wallNormal: [-1, 0, 0], wallVelocity: [-0.3, 0, 0],
  };
  const legacy = applyFloorWallDragLegacyFail(shared);
  const segment = applyFloorWallDragReference(shared);
  assert.equal(legacy.ok, false);
  assert.equal(segment.ok, true);
  assert.ok(segment.dragT > 0 && segment.dragT < 1);
  const tangentialBefore = Math.hypot(velocity.x, velocity.z);
  const tangentialAfter = Math.hypot(segment.velocity.x, segment.velocity.z);
  assert.ok(tangentialAfter < tangentialBefore);
  const fullDamp = 1 - FLOOR_WALL_DRAG_PER_S * dt;
  assert.ok(tangentialAfter > tangentialBefore * fullDamp - 1e-9);
  assert.equal(segment.velocity.y, velocity.y);
});

test('CPU floor wall drag respects competing bottom and inactive wall controls', () => {
  const dt = 0.025 / 3;
  const velocity = { x: -0.3005, y: 0, z: 0.5 };
  const sharedBottom = { bottomNormal: [0, 1, 0], bottomVelocity: [0, 0, 0] };
  const both = applyFloorWallDragReference({
    position: { x: 0, y: 0.001, z: 0 }, velocity, dt,
    floorEnabled: true, floorClearance: 0, rate: FLOOR_WALL_DRAG_PER_S,
    wallActive: true, bottomActive: true,
    wallNormal: [-1, 0, 0], wallVelocity: [-0.3, 0, 0], ...sharedBottom,
  });
  assert.equal(both.ok, true);
  assert.ok(both.dragT > 0 && both.dragT < 1);
  assert.ok(Math.hypot(both.velocity.x, both.velocity.z)
    < Math.hypot(velocity.x, velocity.z));
  const wallOff = applyFloorWallDragReference({
    position: { x: 0, y: 0.001, z: 0 }, velocity, dt,
    floorEnabled: true, floorClearance: 0, rate: FLOOR_WALL_DRAG_PER_S,
    wallActive: false, bottomActive: true, ...sharedBottom,
  });
  const fullDampScale = 1 - FLOOR_WALL_DRAG_PER_S * dt;
  assert.ok(Math.abs(Math.hypot(wallOff.velocity.x, wallOff.velocity.z)
    - Math.hypot(velocity.x, velocity.z) * fullDampScale) < 1e-5);
  const inert = applyFloorWallDragReference({
    position: { x: 0, y: 0.001, z: 0 }, velocity, dt,
    floorEnabled: true, floorClearance: 0, rate: FLOOR_WALL_DRAG_PER_S,
    wallActive: false, bottomActive: false,
  });
  assert.ok(Math.abs(Math.hypot(inert.velocity.x, inert.velocity.z)
    - Math.hypot(velocity.x, velocity.z) * fullDampScale) < 1e-5);
});