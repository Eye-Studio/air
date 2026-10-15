import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('orbital ring uses a 250 m tube at 200 km centerline altitude', () => {
  const context = vm.createContext({ window: {} });
  vm.runInContext(readFileSync(new URL('../engine/ring.js', import.meta.url), 'utf8'), context);
  const ring = context.window.EngineRing.createOrbitalRing({
    center: { x: 0, y: 0, z: 0 }, radius: 6371000, mass: 5.9722e24,
  });
  assert.equal(ring.tubeRadius * 2, 250);
  assert.equal(ring.altitude, 200000);
  assert.equal(ring.majorRadius, 6571000);
});

test('rendered tube uses authored radius and encloses the entire spawn collider', () => {
  const context = vm.createContext({ window: {} });
  for (const file of ['engine/ring.js', 'shaders/webgpu/ray-intersections.js']) {
    vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
  }
  const api = context.window.EngineRing;
  const shader = context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL;
  const renderedRadius = () => Number(shader().match(/fn orbitalRingTubeRadius\(\) -> f32 \{\s*return ([\d.]+);/)[1]);
  const ring = api.createOrbitalRing({ center: { x: 0, y: -6371000, z: 0 }, radius: 6371000, mass: 5.9722e24 });
  const radius = 0.36;
  const spawn = api.spawnInside(ring, radius);
  const centerline = api.centerlinePoint(ring, spawn);
  const distance = Math.hypot(spawn.x - centerline.x, spawn.y - centerline.y, spawn.z - centerline.z);
  assert.equal(renderedRadius(), ring.tubeRadius);
  assert.ok(Math.abs(renderedRadius() - distance - radius - 0.08) < 1e-8);
  // Detect a shader literal returning even when authored dimensions change.
  api.TUBE_RADIUS = 500;
  assert.equal(renderedRadius(), 500);
  delete context.window.EngineRing;
  assert.throws(shader, /shared EngineRing dimensions/);
});

test('native shader assembly tracks the authored ring dependency', () => {
  const build = readFileSync(new URL('../native/build.rs', import.meta.url), 'utf8');
  assert.ok(build.includes('cargo:rerun-if-changed=../engine/ring.js'));
  for (const file of ['native/tools/assemble-shaders.mjs', 'native/tools/validate-pro-passes.mjs']) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.ok(source.indexOf("'engine/ring.js'") < source.indexOf("'shaders/webgpu/ray-intersections.js'"));
  }
});
