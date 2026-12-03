import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { estimateAerialBodyCoverage as estimate } from '../engine/render/aerial-body-coverage.mjs';

const source = readFileSync(new URL('../engine/render/aerial-body-coverage.mjs', import.meta.url), 'utf8');
assert.equal(source.split('includedCells++;').length, 2);
// Test-only observation of accepted cells, without adding a production mask API.
const context = { inspected: [] };
vm.runInNewContext(source.replace('export function estimateAerialBodyCoverage', 'function estimateAerialBodyCoverage')
  .replace('includedCells++;', 'includedCells++; inspected.push([x, y]);') + '\nthis.estimate = estimateAerialBodyCoverage;', context);
const v = (x, y, z) => ({ x, y, z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
function input(patch = {}) {
  return { camera: v(0, 0, 20), center: v(0, 0, 0), radius: 10,
    forward: v(0, 0, -1), right: v(1, 0, 0), up: v(0, 1, 0), fov: 90,
    width: 1024, height: 1024, ...patch };
}
function shaderRay(options, fragX, fragY, jitterX = 0, jitterY = 0) {
  // Independent direct transcription of proScreenUv/proCameraRay; framebuffer
  // jitter Y has browser sign -1. No estimator cone predicate is reused.
  const u = (fragX - .5 * options.width) / options.height + jitterX / options.height;
  const w = -(fragY - .5 * options.height) / options.height - jitterY / options.height;
  const t = Math.tan(options.fov / 180 * Math.PI * .5);
  const ray = v(options.forward.x + u * t * options.right.x + w * t * options.up.x,
    options.forward.y + u * t * options.right.y + w * t * options.up.y,
    options.forward.z + u * t * options.right.z + w * t * options.up.z);
  const n = Math.hypot(ray.x, ray.y, ray.z); return v(ray.x / n, ray.y / n, ray.z / n);
}
function sphereHit(options, direction) {
  const p = v(options.camera.x - options.center.x, options.camera.y - options.center.y, options.camera.z - options.center.z);
  const d = Math.hypot(p.x, p.y, p.z), b = dot(p, direction);
  const discriminant = b * b - (d - options.radius) * (d + options.radius);
  return discriminant >= 0 && -b + Math.sqrt(discriminant) >= 0;
}
function verify(options) {
  context.inspected.length = 0;
  const actual = estimate(options), observed = context.estimate(options);
  assert.deepEqual(JSON.parse(JSON.stringify(observed)), actual);
  assert.equal(context.inspected.length, actual.includedCells);
  const jitters = options.coverageSampleIndex ? [[0, 0], [-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25]] : [[0, 0]];
  for (const [x, y] of context.inspected) for (let dy = 0; dy <= 8; dy++) for (let dx = 0; dx <= 8; dx++) {
    const px = .5 + (options.width - 1) * (x + dx / 8) / 8;
    const py = .5 + (options.height - 1) * (y + dy / 8) / 8;
    for (const [jx, jy] of jitters) assert.equal(sphereHit(options, shaderRay(options, px, py, jx, jy)), true,
      `Miss in accepted cell ${x},${y} at ${px},${py} jitter ${jx},${jy}`);
  }
  return actual;
}
test('default half-range pixel-center projection matches actual shader anchors, not +/-1', () => {
  const p = input(), before = JSON.stringify(p), result = verify(p);
  assert.equal(result.includedCells, 52); assert.equal(result.fraction, 52 / 64);
  assert.equal(result.testedCorners, 81); assert.equal(result.totalCells, 64); assert.ok(Object.isFrozen(result));
  assert.equal(JSON.stringify(p), before);
  const shader = readFileSync(new URL('../shaders/webgpu/ray-pro-gbuffer.js', import.meta.url), 'utf8');
  assert.match(shader, /f32\(pixel.x\) \+ 0.5/);
  assert.match(shader, /\(frag - 0.5 \* uResolution\(\)\) \/ uResolution\(\).y/);
  assert.match(shader, /let rdIdeal = proPrimaryRayDirection\(baseUv\);/);
  assert.match(shader, /if \(legacy\) \{\s*let fovScale = tan\(radians\(uFov\(\)\) \* 0\.5\);\s*return normalize\(uCamForward\(\) \+ baseUv\.x \* fovScale \* uCamRight\(\) \+ baseUv\.y \* fovScale \* uCamUp\(\)\);/);
});
test('dense independent ray/sphere witnesses across aspect, roll, f32 bases and coverage samples', () => {
  let included = 0;
  for (const [width, height] of [[847, 777], [2048, 256], [256, 2048], [1, 1]]) {
    for (const angle of [0, .4, 1.7]) for (const coverageSampleIndex of [0, 1, 2, 3, 4]) {
      const c = Math.fround(Math.cos(angle)), s = Math.fround(Math.sin(angle));
      const p = input({ width, height, coverageSampleIndex, right: v(c, s, 0), up: v(-s, c, 0), fov: 75 });
      const result = verify(p); included += result.includedCells;
      if (coverageSampleIndex > 0) assert.ok(result.fraction <= estimate({ ...p, coverageSampleIndex: 0 }).fraction);
    }
  }
  assert.ok(included > 0);
});
test('large rebases, planetary near-surface camera, reversed directions and grazing margins', () => {
  for (const offset of [0, 1e9, 1e12]) {
    verify(input({ center: v(offset, -offset, offset), camera: v(offset, -offset, offset + 20) }));
    const ground = input({ center: v(offset, -offset, offset), camera: v(offset, -offset, offset + 6371000 + 1000), radius: 6371000 });
    assert.equal(verify(ground).fraction, 1);
    assert.equal(verify({ ...ground, forward: v(0, 0, 1) }).fraction, 0);
  }
  const grazing = input({ camera: v(0, 0, 20), forward: v(.5, 0, -Math.sqrt(.75)), right: v(Math.sqrt(.75), 0, .5), width: 1, height: 1 });
  assert.equal(verify(grazing).fraction, 0);
});
test('inside/on sphere and uncertainty bailouts honestly test zero corners and include no cells', () => {
  for (const z of [0, 9, 10]) {
    const result = estimate(input({ camera: v(0, 0, z) }));
    assert.equal(result.fraction, 0); assert.equal(result.testedCorners, 0); assert.equal(result.reason, 'inside-or-on-sphere');
  }
  const result = estimate(input({ camera: v(1e16, 0, 12), center: v(1e16, 0, 0) }));
  assert.equal(result.fraction, 0); assert.equal(result.reason, 'uncertain-distance');
});
test('strict malformed geometry/basis/FOV/sample inputs reject without evaluating accessors', () => {
  for (const patch of [{ radius: .5 }, { radius: Infinity }, { fov: 0 }, { fov: 179 }, { fov: '90' },
    { width: 0 }, { height: 2.5 }, { width: Infinity }, { coverageSampleIndex: 5 }, { coverageSampleIndex: -1 },
    { coverageSampleIndex: .5 }, { coverageSampleIndex: '1' }, { camera: [0, 0, 20] },
    { camera: v(NaN, 0, 20) }, { up: v(0, 1.01, 0) }, { right: v(0, 1, 0) }, { forward: v(0, 0, 0) }]) {
    assert.throws(() => estimate(input(patch)), TypeError);
  }
  let getters = 0;
  assert.throws(() => estimate(input({ center: { get x() { getters++; return 0; }, y: 0, z: 0 } })), TypeError);
  assert.equal(getters, 0);
});
