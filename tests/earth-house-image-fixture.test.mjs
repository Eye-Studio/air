import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEarthHouseImageFixture } from '../tools/helpers/earth-house-image-fixture.mjs';
import { buildEarthHouseSkyFixture } from '../tools/earth-house-sky-fixture.mjs';

const fixture = await buildEarthHouseImageFixture();
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const near = (a, b, tolerance = 1e-9) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);

test('actual geometry, DEM and world/render frame match the authored sky fixture', async () => {
  const sky = await buildEarthHouseSkyFixture({ directionCount: 1 });
  for (const name of ['geometry', 'terrain', 'worldCenter', 'bodyCenter', 'renderOrigin', 'render_origin', 'samples', 'layout']) {
    assert.deepEqual(fixture[name], sky[name], name);
  }
  assert.equal(fixture.geometry.boxes.length, 13);
  assert.equal(fixture.geometry.spheres.length, 31);
  assert.equal(fixture.terrain[1], 1);
  assert.equal(fixture.player_index, -1);
  assert.equal(fixture.provenance.playerCollisionSphereExcluded, true);
  assert.equal(fixture.skyFixture.geometry, fixture.geometry);
  assert.equal(fixture.skyFixture.terrain, fixture.terrain);
});

test('explicit camera uses real outside/deep floors and production handedness', () => {
  assert.deepEqual([fixture.W, fixture.H], [128, 96]);
  const outside = fixture.samples.find(s => s.name === 'doorway-outside');
  const deep = fixture.samples.find(s => s.name === 'interior-deep');
  const c = fixture.camera;
  for (let i = 0; i < 3; i++) {
    assert.equal(c.positionWorld[i], outside.worldPosition[i] + fixture.north[i] * 4 + fixture.up[i] * 2);
    assert.equal(c.targetWorld[i], deep.worldPosition[i] + fixture.up[i] * 0.9);
    near(cross(c.forward, c.right)[i], c.up[i]);
  }
  for (const a of [c.forward, c.right, c.up]) near(dot(a, a), 1);
  near(dot(c.forward, c.right), 0); near(dot(c.forward, c.up), 0); near(dot(c.right, c.up), 0);
  assert.ok(dot(c.up, fixture.up) > 0.98);
  const toward = c.targetWorld.map((v, i) => v - c.positionWorld[i]);
  near(dot(toward, c.forward), Math.hypot(...toward));
});

test('frame preserves F64 rebasing and physical altitude; premature F32 negative control fails', () => {
  const frame = fixture.frame, c = fixture.camera;
  let lost = 0;
  for (let i = 0; i < 3; i++) {
    assert.equal(frame[4 + i], Math.fround(c.positionWorld[i] - fixture.renderOrigin[i]));
    assert.equal(frame[56 + i], Math.fround(fixture.worldCenter[i] - fixture.renderOrigin[i]));
    assert.equal(frame[60 + i], Math.fround(fixture.renderOrigin[i]));
    for (const [slot, basis] of [[72, c.forward], [76, c.right], [80, c.up]]) assert.equal(frame[slot + i], Math.fround(basis[i]));
    lost = Math.max(lost, Math.abs(Math.fround(c.positionWorld[i]) - Math.fround(fixture.renderOrigin[i]) - frame[4 + i]));
  }
  const height = Math.hypot(...c.positionWorld.map((v, i) => v - fixture.worldCenter[i])) - fixture.geometry.body_radius;
  assert.equal(frame[59], Math.fround(height));
  assert.equal(frame[89], Math.fround(fixture.geometry.body_radius));
  assert.ok(lost > 0.01);
  const wrongHeight = Math.hypot(...c.positionWorld.map((v, i) => Math.fround(v) - Math.fround(fixture.worldCenter[i]))) - Math.fround(fixture.geometry.body_radius);
  assert.ok(Math.abs(wrongHeight - height) > 0.01);
});

test('512-byte frame snapshots are deterministic, defensive and differ only at actual path accessor', async () => {
  const on = fixture.frames.pathOn, off = fixture.frames.pathOff;
  assert.ok(on instanceof Float32Array); assert.equal(on.byteLength, 512);
  assert.ok(on.every(Number.isFinite));
  assert.deepEqual(on, fixture.frame);
  assert.deepEqual([...on.keys()].filter(i => on[i] !== off[i]), [63]);
  assert.equal(on[63], 1); assert.equal(off[63], 0);
  assert.equal(on[20], 0, 'Ambient must not mask indirect sky');
  assert.equal(on[39], 0, 'Headlamp disabled');
  assert.equal(on[90], 0, 'No local line lights');
  for (const slot of [15, 17, 19, 10, 52, 54, 55, 75, 79, 83, 88]) {
    assert.equal(on[slot], 0, `Disabled optical/reflection/character flag ${slot}`);
  }
  assert.equal(on[43], 36); assert.equal(on[44], 1); assert.equal(on[46], 1);
  const sun = fixture.up.map((v, i) => v * 0.6 - fixture.north[i] * 0.8);
  const length = Math.hypot(...sun);
  for (let i = 0; i < 3; i++) assert.equal(on[40 + i], Math.fround(sun[i] / length));
  assert.equal(on[27], 31); assert.equal(on[31], 13);
  on.fill(123); assert.notEqual(fixture.frame[0], 123);
  assert.ok(Object.isFrozen(fixture.camera.positionWorld));
  const again = await buildEarthHouseImageFixture();
  assert.deepEqual(fixture.frame, again.frame);
  const header = readFileSync(new URL('../shaders/webgpu/ray-header.js', import.meta.url), 'utf8');
  assert.match(header, /fn uRenderSolverMode\(\) -> f32 \{ return u.renderOriginPad.w; \}/);
  const entry = readFileSync(new URL('../shaders/webgpu/ray-indirect-entry.js', import.meta.url), 'utf8');
  assert.match(entry, /uRenderSolverMode\(\) > 0.5/);
});

test('dimensions are explicit and malformed options fail before loading assets', async () => {
  const small = await buildEarthHouseImageFixture({ width: 64, height: 48 });
  assert.deepEqual([...small.frame.slice(0, 2)], [64, 48]);
  for (const options of [null, [], { width: 0 }, { height: 1.5 }, { width: 4097 }, { unknown: true }]) {
    await assert.rejects(buildEarthHouseImageFixture(options));
  }
});
