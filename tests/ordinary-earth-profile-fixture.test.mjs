import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOrdinaryEarthProfileFixture } from '../tools/helpers/ordinary-earth-profile-fixture.mjs';
import { buildIndirectPrimaryFrameFixture } from '../tools/helpers/indirect-primary-frame-fixture.mjs';
import { createGeographicView } from '../env/browser/geographic-view.mjs';
import { createEngineVmHost, loadEngineScripts } from '../native/tools/earth-terrain-assets.mjs';

const QUERY = '?geoLat=22.99973&geoLon=0&geoHeight=370&geoPitch=-45';
const vec = p => [p.x, p.y, p.z];
const plain = value => JSON.parse(JSON.stringify(value));
const close = (a, b, tolerance = 1e-9) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);
let fixture;
const current = () => fixture ??= buildOrdinaryEarthProfileFixture();

test('close preset stays anchored to real Earth height and never modifies the scene population', async () => {
  const base = await current(), closeView = await buildOrdinaryEarthProfileFixture({ preset: 'close' });
  assert.deepEqual(closeView.scene.geometry, base.scene.geometry);
  assert.deepEqual(closeView.scene.relief, base.scene.relief);
  close(closeView.metadata.cameraHeight, base.scene.metadata.cameraHeight + 1.6, 1e-6);
  assert.equal(closeView.metadata.preset, 'ordinary-earth-close-profile');
  assert.equal(new URLSearchParams(closeView.metadata.query).get('geoPitch'), '-5');
  await assert.rejects(buildOrdinaryEarthProfileFixture({ preset: 'unknown' }), /Known Earth/);
});

test('geographic preset uses shared world camera, metric height and F64 rebasing', async () => {
  const { frame, metadata: m, scene } = await current();
  const { context, window } = createEngineVmHost();
  loadEngineScripts(context, ['world.js']);
  const s = scene.metadata;
  const view = createGeographicView(QUERY, window.EngineWorld, {
    center: { x: s.bodyCenter[0], y: s.bodyCenter[1], z: s.bodyCenter[2] }, radius: s.radius,
  });
  assert.deepEqual(m.cameraWorld, vec(view.eye));
  assert.deepEqual(m.camera, m.cameraWorld.map((v, i) => v - s.origin[i]));
  const radialHeight = Math.hypot(...m.cameraWorld.map((v, i) => v - s.bodyCenter[i])) - s.radius;
  close(m.cameraHeight, radialHeight);
  close(m.cameraHeight, 370, 1e-7);
  assert.equal(frame[59], Math.fround(radialHeight));
  for (const [axis, offset] of [['forward', 72], ['right', 76], ['up', 80]]) {
    assert.deepEqual(m.basis[axis], plain(vec(view[axis])));
    close(Math.hypot(...m.basis[axis]), 1);
    for (let i = 0; i < 3; i++) assert.ok(frame[offset + i] === Math.fround(m.basis[axis][i]));
  }
  for (let i = 0; i < 3; i++) {
    assert.ok(frame[4 + i] === Math.fround(m.camera[i]));
    close(m.targetWorld[i], m.cameraWorld[i] + m.basis.forward[i] * frame[11]);
    close(m.target[i], m.targetWorld[i] - s.origin[i]);
  }
  assert.ok(m.camera.some((v, i) => Math.fround(v) !== Math.fround(Math.fround(m.cameraWorld[i]) - Math.fround(s.origin[i]))),
    'preset must witness why world coordinates cannot be rounded before rebasing');
});

test('fixture retains base schema, actual geometry/relief, material policy and non-camera lanes', async () => {
  const f = await current();
  const base = await buildIndirectPrimaryFrameFixture({ width: 512, height: 320 });
  assert.deepEqual(Object.keys(f).sort(), Object.keys(base).sort());
  assert.ok(f.frame instanceof Float32Array && f.frame.length === 128);
  assert.ok(f.frame.every(Number.isFinite));
  assert.equal(f.frame[0], 512); assert.equal(f.frame[1], 320);
  assert.equal(f.metadata.width, 512); assert.equal(f.metadata.height, 320);
  assert.deepEqual(plain(f.scene.geometry), plain(base.scene.geometry));
  for (const key of ['frame', 'terrain', 'relief', 'packedRays']) assert.deepEqual(f.scene[key], base.scene[key], key);
  for (const key of ['params', 'packing', 'counts', 'realdata', 'origin', 'radius', 'fov', 'version']) {
    assert.deepEqual(f.metadata[key], base.metadata[key], key);
  }
  const changed = new Set([4, 5, 6, 59, 72, 73, 74, 76, 77, 78, 80, 81, 82]);
  for (let i = 0; i < f.frame.length; i++) if (!changed.has(i)) assert.equal(f.frame[i], base.frame[i], `lane ${i}`);
  assert.equal(f.program.canonical, base.program.canonical);
  assert.equal(f.program.trace, base.program.trace);
  assert.deepEqual(plain(f.program.contracts), plain(base.program.contracts));
  assert.equal(typeof f.program.selector.selectStageModuleSource, 'function');
  assert.notEqual(f.frame, f.scene.frame);
});

test('metadata explicitly limits the profile and remains plain serializable', async () => {
  const { metadata: m } = await current();
  assert.equal(m.preset, 'ordinary-earth-profile');
  assert.equal(m.query, QUERY);
  for (const limit of ['no actor', 'no atlas', 'not ordinary game FPS', 'no GPU, browser, visual or native runtime acceptance']) {
    assert.ok(m.scope.includes(limit), limit);
  }
  assert.deepEqual(structuredClone(m), plain(m));
});
