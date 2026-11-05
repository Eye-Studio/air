import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createProRayProjection } from '../rhi/pro-ray-projection.mjs';

const root = new URL('../', import.meta.url);
const context = vm.createContext({ window: {} });
for (const file of ['shaders/webgpu/ray-header.js', 'shaders/webgpu/ray-pro-gbuffer.js']) {
  vm.runInContext(readFileSync(new URL(file, root), 'utf8'), context);
}
const chunks = context.window.EngineShaderChunks.webgpuRay;
const coverageSource = chunks.createCoverageSamplePatternWGSL();
// Read the ACTUAL five phases, not a second independently maintained table.
const phases = [[0, 0], ...Array.from(coverageSource.matchAll(
  /vec2f\((-?0\.25),\s*(-?0\.25)\)/g), m => [Number(m[1]), Number(m[2])])];

function options() {
  return {
    camera: { position: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1] },
    fovDegrees: 67,
    view: { width: 753, height: 491, eyeOffsetX: 0, framebufferWidth: 753, framebufferHeight: 491 },
    coverageOffset: [0, 0], rayYSign: -1, near: 0.1, far: 5000,
  };
}

// Independent direct evaluation of the canonical pinhole ray equations.
function pointOnRay(o, pixel, distance) {
  const { width, height, eyeOffsetX } = o.view;
  const x = (pixel[0] + 0.5 - eyeOffsetX - width / 2 + o.coverageOffset[0]) / height;
  const y = o.rayYSign * (pixel[1] + 0.5 - height / 2 + o.coverageOffset[1]) / height;
  const t = Math.tan(o.fovDegrees * Math.PI / 360);
  const d = o.camera.forward.map((f, i) => f + t * (x * o.camera.right[i] + y * o.camera.up[i]));
  const length = Math.hypot(...d);
  return d.map((v, i) => o.camera.position[i] + distance * v / length);
}

function project(p, point) {
  const v = point.map((x, i) => x - p.origin[i]);
  const clip = [0, 1, 2, 3].map(r => p.matrix[r] * v[0]
    + p.matrix[4 + r] * v[1] + p.matrix[8 + r] * v[2] + p.matrix[12 + r]);
  const vp = p.viewport;
  return [vp.x + (clip[0] / clip[3] + 1) * vp.width / 2,
    vp.y + (1 - clip[1] / clip[3]) * vp.height / 2, clip[2] / clip[3]];
}

function close(actual, expected, epsilon = 0.0002) {
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} != ${expected}`);
}

test('canonical source contract and all five actual coverage phases', () => {
  assert.equal(phases.length, 5);
  const source = chunks.createRayProGBufferCommonWGSL();
  assert.match(source, /frag.x = frag.x - uEyeOffsetX\(\)/);
  assert.match(source, /baseUv.y = -baseUv.y/);
  assert.match(source, /coverage.y \* u.prevCamRight.w \/ resY/);
  assert.match(source, /tan\(radians\(uFov\(\)\) \* 0.5\)/);
  assert.match(source, /forward \+ baseUv.x \* fovScale \* right \+ baseUv.y \* fovScale \* up/);
});

test('actual native assembler rewrite pins unflipped legacy Y and signed framebuffer jitter', () => {
  const assembler = readFileSync(new URL('native/tools/assemble-shaders.mjs', root), 'utf8');
  const rewrite = assembler.match(/^function applyNativeYConvention\(wgsl\) \{[\s\S]*?^\}/m);
  assert.ok(rewrite, 'native assembler must expose the inspected rewrite');
  // Execute only the actual pure rewrite, never the assembly script or its I/O.
  const applyNativeYConvention = vm.runInNewContext(`(${rewrite[0]})`);
  const browser = chunks.createRayProGBufferCommonWGSL();
  const native = applyNativeYConvention(browser);
  assert.notEqual(native, browser);
  assert.equal(native, browser.replace('  baseUv.y = -baseUv.y;\n',
    '  // native: skip browser canvas Y flip\n'));
  const screenUv = native.match(/fn proScreenUv\(pixel: vec2i, dims: vec2u\) -> vec2f \{[\s\S]*?\n\}/);
  assert.ok(screenUv);
  assert.equal(screenUv[0], `fn proScreenUv(pixel: vec2i, dims: vec2u) -> vec2f {
  var frag = vec2f(f32(pixel.x) + 0.5, f32(pixel.y) + 0.5);
  frag.x = frag.x - uEyeOffsetX();
  var baseUv = (frag - 0.5 * uResolution()) / uResolution().y;
  // native: skip browser canvas Y flip
  let coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w);
  if (u.orbitalDetail.w != 0.0) {
    let resY = uResolution().y;
    baseUv.x = baseUv.x + coverage.x / resY;
    // Native strips the canvas Y flip above; this is framebuffer sample dy.
    baseUv.y = baseUv.y + coverage.y * u.prevCamRight.w / resY;
  }
  return baseUv;
}`);
  assert.match(assembler, /legacyFragment \? applyNativeYConvention\(source\) : source/);
  assert.match(assembler, /writeWgsl\(join\(outDir, 'ray.wgsl'\), rayWgsl, true\)/);
  // Shared native Pro COMPUTE does not use the legacy rewrite: its sign is -1.
  assert.match(assembler, /writeWgsl\(join\(outDir, `ray-\$\{passId\}\.wgsl`\), passWgsl\)/);
});

for (const sign of [-1, 1]) {
  test(`ray/pixel equivalence: ${sign === 1 ? 'native legacy unflipped' : 'browser/shared native compute'} orientation, five phases, stereo, rotation and motion`, () => {
    for (const stereo of [false, true]) for (const moving of [false, true]) {
      for (const coverageOffset of phases) {
        const o = options();
        o.rayYSign = sign;
        o.coverageOffset = coverageOffset;
        if (stereo) Object.assign(o.view, { eyeOffsetX: 753, framebufferWidth: 1506 });
        if (moving) {
          const c = Math.cos(0.71), s = Math.sin(0.71);
          const cp = Math.cos(-0.38), sp = Math.sin(-0.38);
          o.camera = { position: [37.125, -18.75, 99.5], right: [c, 0, s],
            up: [-s * sp, cp, c * sp], forward: [s * cp, sp, -c * cp] };
        }
        const p = createProRayProjection(o);
        assert.ok(p.matrix instanceof Float32Array);
        assert.ok(p.origin instanceof Float64Array);
        for (const [x, y] of [[0, 0], [752, 490], [376, 245], [137, 398]]) {
          const pixel = [x + o.view.eyeOffsetX, y];
          for (const distance of [0.3, 3, 97, 3000]) {
            const projected = project(p, pointOnRay(o, pixel, distance));
            close(projected[0], pixel[0] + 0.5);
            close(projected[1], pixel[1] + 0.5);
          }
        }
      }
    }
  });
}

test('forward depth near/far is WebGPU [0,1], not normalized-ray distance', () => {
  const o = options();
  const p = createProRayProjection(o);
  for (const [z, expected] of [[o.near, 0], [o.far, 1]]) {
    close(project(p, [0, 0, -z])[2], expected, 1e-6);
  }
  assert.ok(project(p, [0, 0, -o.near / 2])[2] < 0);
  assert.ok(project(p, [0, 0, -o.far * 2])[2] > 1);
  assert.deepEqual(p.viewport, { x: 0, y: 0, width: 753, height: 491, minDepth: 0, maxDepth: 1 });
});

test('reverse depth keeps identical rays and supports finite or infinite far', () => {
  for (const far of [5000, Infinity]) {
    const o = options(); o.depthMode = 'reverse'; o.far = far;
    const p = createProRayProjection(o);
    close(project(p, [0, 0, -o.near])[2], 1, 1e-6);
    if (Number.isFinite(far)) close(project(p, [0, 0, -far])[2], 0, 1e-8);
    else {
      assert.equal(p.matrix[10], -0);
      close(project(p, [0, 0, -1e9])[2], o.near / 1e9, 1e-17);
    }
    assert.ok(project(p, [0, 0, -o.near / 2])[2] > 1);
    for (const pixel of [[137, 398], [0, 0], [752, 490]]) {
      const point = pointOnRay(o, pixel, 27);
      close(project(p, point)[0], pixel[0] + .5);
      close(project(p, point)[1], pixel[1] + .5);
    }
  }
  const o = options(); o.far = Infinity;
  assert.throws(() => createProRayProjection(o));
  o.depthMode = 'reverse'; o.near = 2 ** -140;
  assert.throws(() => createProRayProjection(o));
  o.near = .1; o.depthMode = 'unknown';
  assert.throws(() => createProRayProjection(o));
});

test('rejects malformed/incoherent inputs instead of repairing them', () => {
  assert.throws(() => createProRayProjection());
  const mutations = [
    o => { o.camera.position = [0, NaN, 0]; },
    o => { o.camera.right = [2, 0, 0]; },
    o => { o.camera.up = [1, 0, 0]; },
    o => { o.camera.forward = [0, 0]; },
    o => { o.coverageOffset = [Infinity, 0]; },
    o => { o.coverageOffset = [0.6, 0]; },
    o => { o.coverageOffset = undefined; },
    ...[0, 180, NaN, '67'].map(v => o => { o.fovDegrees = v; }),
    ...[0, 2, undefined].map(v => o => { o.rayYSign = v; }),
    ...[0, -1, Infinity].map(v => o => { o.near = v; }),
    o => { o.far = o.near; },
    o => { o.far = 1e30; },
    o => { o.view.width = 0; },
    o => { o.view.height = 3.5; },
    o => { o.view.eyeOffsetX = -1; },
    o => { o.view.eyeOffsetX = 1; },
    o => { o.view.framebufferHeight = 490; },
    o => { o.view.framebufferWidth = 2 ** 23 + 1; },
  ];
  for (const mutate of mutations) {
    const o = options();
    mutate(o);
    assert.throws(() => createProRayProjection(o), undefined, mutate.toString());
  }
});

test('conventional perspective wrong-scale mutation fails the independent pixel oracle', () => {
  const o = options();
  const p = createProRayProjection(o);
  const point = pointOnRay(o, [137, 398], 17);
  close(project(p, point)[0], 137.5);
  for (const i of [0, 4, 8, 1, 5, 9]) p.matrix[i] *= 0.5;
  assert.ok(Math.abs(project(p, point)[0] - 137.5) > 100);
  assert.ok(Math.abs(project(p, point)[1] - 398.5) > 50);
});

test('snapshots input without mutation, with no f32 camera translation', () => {
  const o = options();
  o.camera.position = [37.123456789, -9.25, 81];
  const before = structuredClone(o);
  const p = createProRayProjection(o);
  assert.deepEqual(o, before);
  assert.equal(p.origin[0], o.camera.position[0]);
  assert.equal(p.matrix[12], 0);
  assert.equal(p.matrix[13], 0);
  assert.equal(p.matrix[15], 0);
  o.camera.position[0] = 999;
  assert.equal(p.origin[0], before.camera.position[0]);
});
