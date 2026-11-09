import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildIndirectPrimaryFrameFixture } from '../tools/helpers/indirect-primary-frame-fixture.mjs';
import { packControlledSceneGeometry } from '../tools/helpers/controlled-scene-buffers.mjs';

const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const close = (a, b, epsilon = 1e-9) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`);
const plain = value => JSON.parse(JSON.stringify(value));
let fixture;
const current = () => fixture ??= buildIndirectPrimaryFrameFixture();

test('dimensions reject before scene loading or source construction', async () => {
  for (const value of [0, -1, 513, 1.5, NaN, Infinity, '128', null]) {
    await assert.rejects(buildIndirectPrimaryFrameFixture({ width: value }), RangeError);
    await assert.rejects(buildIndirectPrimaryFrameFixture({ height: value }), RangeError);
  }
});

test('actual doorway camera is orthonormal, outside, downward and uses engine right convention', async () => {
  const { metadata: m, scene } = await current();
  const { forward, right, up } = m.basis;
  const surface = scene.metadata;
  const outside = surface.receivers.find(r => r.name === 'doorway-outside');
  const near = surface.receivers.find(r => r.name === 'doorway-near');
  for (const axis of [forward, right, up]) close(Math.hypot(...axis), 1);
  close(dot(forward, right), 0); close(dot(forward, up), 0); close(dot(right, up), 0);
  const expectedRight = cross(surface.up, forward);
  close(dot(right, expectedRight) / Math.hypot(...expectedRight), 1);
  close(dot(up, surface.up), Math.sqrt(1 - dot(forward, surface.up) ** 2));
  assert.ok(dot(forward, surface.north) < -.9);
  assert.ok(dot(forward, surface.up) < -.1 && dot(forward, surface.up) > -.3);
  close(dot(sub(m.cameraWorld, outside.worldPosition), surface.north), 6);
  close(dot(sub(m.cameraWorld, outside.worldPosition), surface.up), 2.2);
  close(dot(sub(m.targetWorld, near.worldPosition), surface.up), .9);
  const direction = sub(m.target, m.camera);
  close(dot(direction, forward) / Math.hypot(...direction), 1);
  for (let i = 0; i < 3; i++) {
    close(m.camera[i], m.cameraWorld[i] - m.origin[i]);
    close(m.target[i], m.targetWorld[i] - m.origin[i]);
  }
});

test('current frame is copied with real counts, metric camera altitude and documented lanes', async () => {
  const { frame, scene, metadata: m } = await current();
  assert.ok(frame instanceof Float32Array && frame.length === 128);
  assert.notEqual(frame, scene.frame);
  assert.equal(frame[0], 128); assert.equal(frame[1], 96);
  assert.equal(frame[27], scene.geometry.spheres.length);
  assert.equal(frame[31], scene.geometry.boxes.length);
  assert.ok(frame[27] > 0 && frame[27] <= 32 && frame[31] > 0 && frame[31] <= 32);
  assert.equal(frame[63], 1); assert.equal(frame[123], 1);
  assert.equal(m.radius, scene.metadata.radius);
  assert.deepEqual(m.origin, scene.metadata.origin);
  assert.equal(frame[59], Math.fround(Math.hypot(...sub(m.cameraWorld, scene.metadata.bodyCenter)) - scene.metadata.radius));
  for (const [offset, vector] of [[4, m.camera], [72, m.basis.forward], [76, m.basis.right], [80, m.basis.up]]) {
    // JSON provenance cannot retain signed zero; the GPU frame can.
    for (let i = 0; i < 3; i++) assert.ok(frame[offset + i] === Math.fround(vector[i]));
  }
  const changed = new Set([0, 1, 4, 5, 6, 11, 27, 31, 59, 63, 72, 73, 74, 76, 77, 78, 80, 81, 82, 123]);
  for (let i = 0; i < frame.length; i++) if (!changed.has(i)) assert.equal(frame[i], scene.frame[i], `preserve lane ${i}`);
  assert.ok(frame.every(Number.isFinite));
});

test('custom odd and maximum dimensions retain the same scene and program construction', async () => {
  const baseline = await current();
  for (const [width, height] of [[127, 95], [512, 512]]) {
    const fixture = await buildIndirectPrimaryFrameFixture({ width, height });
    assert.equal(fixture.frame[0], width); assert.equal(fixture.frame[1], height);
    assert.equal(fixture.metadata.width, width); assert.equal(fixture.metadata.height, height);
    assert.equal(fixture.program.canonical, baseline.program.canonical);
    assert.equal(fixture.program.trace, baseline.program.trace);
    assert.deepEqual(plain(fixture.scene.geometry), plain(baseline.scene.geometry));
    assert.deepEqual(fixture.frame.slice(2), baseline.frame.slice(2));
  }
});

test('real house boxes and doorway floor fit the camera frustum, without fabricated hits', async () => {
  const { metadata: m, scene } = await current();
  const project = p => {
    const d = sub(p, m.camera), z = dot(d, m.basis.forward);
    // proScreenUv spans +/-0.5 vertically before proCameraRay's fovScale.
    const halfY = .5 * z * Math.tan(m.fov * Math.PI / 360);
    return { z, x: dot(d, m.basis.right) / (halfY * m.width / m.height), y: dot(d, m.basis.up) / halfY };
  };
  const floor = project(scene.metadata.receivers.find(r => r.name === 'doorway-near').position);
  assert.ok(floor.z > 0 && Math.abs(floor.x) < 1 && floor.y < 0 && floor.y > -1);
  // House wall/roof material colors and dimensions come from current scene geometry.
  const house = scene.geometry.boxes.filter(b => b.half.some(v => v >= 1.5) &&
    (b.color.every((v, i) => v === [.58, .53, .46][i]) || b.color.every((v, i) => v === [.38, .31, .25][i])));
  assert.ok(house.length >= 5);
  assert.ok(house.some(b => { const p = project(b.center); return p.z > 0 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1; }));
  assert.ok(scene.terrain[1] === 1 && scene.relief[9] > 16);
  assert.ok(!('gbuffer' in scene));
});

test('canonical and selected primary source use the identical current fixed-pack32 capabilities and Pro contracts', async () => {
  const { metadata: m, program } = await current();
  assert.deepEqual(m.params, { maxSpheres: 32, worldGeometry: true, globalRelief: true,
    orbitalGeometry: false, primaryWater: false, cloudTransport: false,
    lineLighting: false, pointDiffuseSky: true, physicalIndirect: true });
  const h = await loadRayTransport('glass');
  assert.equal(program.canonical, h.manifest.buildRayPassWGSL(h.ray, 'indirect', { ...m.params, pruneStageFunctions: false }));
  assert.equal(program.trace, h.window.EngineWgslModuleSelector.selectStageModuleSource(
    h.manifest.buildRayPassWGSL(h.ray, 'trace', m.params), 'traceMain'));
  assert.match(program.canonical, /fn pathIndirect\(/);
  assert.match(program.trace, /fn traceMain\(/);
  assert.match(program.trace, /globalRelief/);
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8'), { window: h.window });
  assert.deepEqual(plain(program.contracts), plain(h.window.EngineWebGPUProPipelines.getProResourceContracts()));
  assert.equal(typeof program.selector.selectStageModuleSource, 'function');
  assert.deepEqual(m.packing, { maxSpheres: 32, maxBoxes: 32, sphereStrideFloats: 16, boxStrideFloats: 24 });
  const { spheres, boxes } = packControlledSceneGeometry((await current()).scene.geometry);
  assert.equal(spheres.length, 32 * 16); assert.equal(boxes.length, 32 * 24);
  const geometry = (await current()).scene.geometry;
  for (const [i, sphere] of geometry.spheres.entries()) {
    assert.deepEqual([...spheres.slice(i * 16, i * 16 + 4)], [...sphere.center, sphere.radius].map(Math.fround));
  }
  assert.ok(spheres.slice(geometry.spheres.length * 16).every(v => v === 0));
});

test('realdata provenance is plain serializable and retains current source requests and missing-detail status', async () => {
  const { metadata: m, scene } = await current();
  assert.deepEqual(structuredClone(m), plain(m));
  assert.deepEqual(m.realdata.requests, plain(scene.metadata.requests));
  assert.ok(m.realdata.requests.filter(r => r.url.endsWith('.airtile') && r.status === 200).length >= 4);
  for (const request of m.realdata.requests) assert.match(request.sha256, /^[0-9a-f]{64}$/);
  assert.equal(m.realdata.pointDetail, scene.metadata.pointDetail);
  if (!m.realdata.pointDetail) assert.equal(m.realdata.pointStatus.status, 'unavailable');
  assert.match(m.scope, /no synthetic G-buffer, GPU, visual, native or performance acceptance/);
});
