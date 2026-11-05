import test from 'node:test';
import assert from 'node:assert/strict';
import { packTerrainResidentView } from '../rhi/terrain-resident-view.mjs';
import { createTerrainAnalyticCoverageWGSL } from '../shaders/webgpu/terrain-analytic-coverage.mjs';

const origin = [6371000, -2000000, 3000000];
const options = () => ({ renderOrigin: [...origin],
  camera: { position: origin.map((v, i) => v + [8, 1.75, -4][i]),
    right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, -1] },
  fovDegrees: 60, view: { width: 16, height: 24, eyeOffsetX: 16, framebufferWidth: 32, framebufferHeight: 24 },
  coverageOffset: [.25, -.25], rayYSign: -1, near: .1, far: Infinity, depthMode: 'reverse' });

test('resident view packs a 96-byte local offset block without global matrix translations', () => {
  const input = options(), before = structuredClone(input), result = packTerrainResidentView(input);
  assert.equal(result.uniforms.byteLength, 96);
  assert.deepEqual(Array.from(result.uniforms.slice(16)), [16, 0, 16, 24, 8, 1.75, -4, 0]);
  assert.deepEqual(input, before);
  assert.equal(result.offsetErrorMeters, 0);
  for (const index of [12, 13, 15]) assert.equal(result.uniforms[index], 0);
  const shifted = options();
  shifted.renderOrigin = shifted.renderOrigin.map(v => v + 1e8);
  shifted.camera.position = shifted.camera.position.map(v => v + 1e8);
  assert.deepEqual(packTerrainResidentView(shifted).uniforms, result.uniforms);
});

test('movement changes only the offset; rebasing preserves local camera-relative geometry', () => {
  const input = options(), a = packTerrainResidentView(input);
  input.camera.position[0] += 2;
  const b = packTerrainResidentView(input);
  assert.deepEqual(a.uniforms.slice(0, 20), b.uniforms.slice(0, 20));
  assert.equal(b.uniforms[20] - a.uniforms[20], 2);
  const vertex = [20, 4, -12], rebased = options();
  const shift = [16, -8, 32];
  rebased.renderOrigin = rebased.renderOrigin.map((v, i) => v + shift[i]);
  const c = packTerrainResidentView(rebased);
  assert.deepEqual(vertex.map((v, i) => Math.fround(v - a.uniforms[20 + i])),
    vertex.map((v, i) => Math.fround((v - shift[i]) - c.uniforms[20 + i])));
});

test('invalid origins and offsets requiring a rebase fail closed', () => {
  for (const renderOrigin of [undefined, [0, 0], [0, 0, NaN], ['0', 0, 0], new Float32Array(3)]) {
    assert.throws(() => packTerrainResidentView({ ...options(), renderOrigin }));
  }
  for (const maxOffsetErrorMeters of [-1, NaN, Infinity, '1']) {
    assert.throws(() => packTerrainResidentView({ ...options(), maxOffsetErrorMeters }));
  }
  const input = options(); input.camera.position[0] += .1;
  assert.throws(() => packTerrainResidentView({ ...input, maxOffsetErrorMeters: 0 }), /rebase required/);
  input.camera.position[0] += 1e8;
  assert.throws(() => packTerrainResidentView(input), /rebase required/);
});

test('resident WGSL subtracts once before clipping and carries camera-relative analytic vertices', () => {
  const triangle = 'fn terrainIntersectTriangle() {}';
  const previous = createTerrainAnalyticCoverageWGSL(triangle);
  assert.equal(previous, createTerrainAnalyticCoverageWGSL(triangle, null, { residentOrigin: false }));
  for (const clipDepth of [false, true]) {
    const source = createTerrainAnalyticCoverageWGSL(triangle, null, { clipDepth, residentOrigin: true });
    assert.equal(source.split('- terrainView.cameraOffset.xyz').length, 4);
    assert.match(source, /viewport: vec4f, cameraOffset: vec4f/);
    assert.match(source, /out.a = a; out.b = b; out.c = c;/);
  }
  assert.throws(() => createTerrainAnalyticCoverageWGSL(triangle, null, { residentOrigin: 1 }));
});
