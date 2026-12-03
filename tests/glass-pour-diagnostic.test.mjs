import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  fieldAt, pourIntent, pourDenseAbQueries, enableFloorWallDragWitness, applyFloorWallDragReference,
  FLOOR_WALL_DRAG_PER_S,
} from './glass-pour-gpu.mjs';

const FLOOR_WALL_DRAG_ANCHOR = 'const LIQUID_FLOOR_WALL_DRAG_PER_S: f32 = 0.0;';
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
  assert.match(queries.controlA, /floorWallDrag=0$/);
  assert.match(queries.candidateB, /floorWallDrag=1$/);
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