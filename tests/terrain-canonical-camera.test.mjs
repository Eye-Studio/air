import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createTerrainCanonicalCamera } from '../tools/terrain-canonical-camera.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const camera = await createTerrainCanonicalCamera();
const transport = await loadRayTransport('specular');
const selector = transport.window.EngineWgslModuleSelector;
const options = { width: 640, height: 360, eyeOffsetX: 640, fovDegrees: 73,
  phase: 4, rayYSign: -1, right: [2, 0, 0], up: [0, 3, 0], forward: [0, 0, -4] };

test('closed canonical camera source differs only by the single binding relocation', () => {
  const wrapper = `
fn terrainPrimaryPixelRay(pixel:vec2i)->vec3f {
  let baseUv=proScreenUv(pixel,vec2u(uResolution()));
  return proCameraRay(baseUv,vec2f(0.0),0.0);
}
`;
  const raw = selector.selectStageModuleSource(transport.source + wrapper, 'terrainPrimaryPixelRay');
  const binding = '@group(0) @binding(0) var<uniform> u: FrameUniforms;';
  assert.equal(raw.split(binding).length, 2);
  assert.equal(camera.wgsl, raw.replace(binding, '@group(0) @binding(2) var<uniform> u: FrameUniforms;'));
  const common = transport.ray.createRayProGBufferCommonWGSL();
  for (const name of ['proScreenUv', 'proCameraRay']) {
    assert.equal(selector.functionRange(camera.wgsl, name).text, selector.functionRange(common, name).text);
  }
  for (const name of ['uCamRight', 'uCamUp', 'uCamForward']) {
    assert.match(selector.functionRange(camera.wgsl, name).text, /return normalize\(u\.camera\w+\.xyz\);/);
  }
  assert.equal((camera.wgsl.match(/var<uniform> u: FrameUniforms;/g) ?? []).length, 1);
  assert.equal(camera.wgsl, selector.selectStageModuleSource(camera.wgsl, 'terrainPrimaryPixelRay'));
});

test('uniform byte layout matches emitted member order with camera-relative zero position', () => {
  const body = transport.source.match(/struct FrameUniforms\s*\{([^}]+)\}/)[1].replace(/\/\/[^\n]*/g, '');
  const members = [...body.matchAll(/(\w+)\s*:\s*vec4f\s*,/g)].map(m => m[1]);
  const fields = new Map(members.map((name, index) => [name, index * 4]));
  const uniforms = camera.makeUniforms(options);
  assert.ok(uniforms instanceof Float32Array);
  assert.equal(camera.uniformByteLength, members.length * 16);
  assert.equal(uniforms.byteLength, camera.uniformByteLength);
  // Independent current RHI ABI witnesses: these catch accidental field/byte confusion.
  assert.equal(fields.get('cameraForward') * 4, 288);
  assert.equal(fields.get('orbitalDetail') * 4, 416);
  assert.equal(fields.get('prevCamRight') * 4, 464);
  const expected = new Float32Array(members.length * 4);
  expected.set([640, 360, 640, 0], fields.get('resolutionEyeTime'));
  expected[fields.get('camPosFov') + 3] = 73;
  expected[fields.get('orbitalDetail') + 3] = 4;
  expected[fields.get('prevCamRight') + 3] = -1;
  expected.set([2, 0, 0], fields.get('cameraRight'));
  expected.set([0, 3, 0], fields.get('cameraUp'));
  expected.set([0, 0, -4], fields.get('cameraForward'));
  assert.deepEqual(new Uint8Array(uniforms.buffer), new Uint8Array(expected.buffer));
  assert.deepEqual(Array.from(uniforms.slice(fields.get('camPosFov'), fields.get('camPosFov') + 3)), [0, 0, 0]);
  uniforms.fill(99);
  assert.deepEqual(camera.makeUniforms(options), expected, 'fresh allocation, no stale values');
  for (let phase = 0; phase <= 4; phase++) {
    for (const rayYSign of [-1, 1]) {
      const data = camera.makeUniforms({ ...options, phase, rayYSign });
      assert.equal(data[fields.get('orbitalDetail') + 3], phase);
      assert.equal(data[fields.get('prevCamRight') + 3], rayYSign);
    }
  }
});

test('camera defaults and typed basis preserve canonical source normalization', () => {
  const data = camera.makeUniforms({ width: 1, height: 1, fovDegrees: 60 });
  assert.equal(data[2], 0);
  assert.deepEqual(Array.from(data.slice(72, 84)), [0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0]);
  assert.doesNotThrow(() => camera.makeUniforms({ ...options, right: new Float64Array([2, 0, 0]) }));
});

test('joint normalized basis rank rejects singular inputs without rejecting valid scales or handedness', () => {
  for (const basis of [
    { right: [0, 0, -1], up: [0, 1, 0], forward: [0, 0, 1] },
    { right: [1, 0, 0], up: [0, 1, 0], forward: [1, 1, 0] },
    { right: [1, 0, 0], up: [0, 1, 0], forward: [1, 0, 1e-7] },
    { right: [1e10, 0, 0], up: [0, 1e-10, 0], forward: [1e5, 0, 1e-2] },
  ]) {
    assert.throws(() => camera.makeUniforms({ ...options, ...basis }), /normalized determinant/);
  }
  for (const sign of [-1, 1]) {
    const data = camera.makeUniforms({ ...options,
      right: [1e10, 0, 0], up: [0, 1e-10, 0], forward: [0, 0, sign * 4] });
    assert.equal(data[76], Math.fround(1e10));
    assert.equal(data[81], Math.fround(1e-10));
    assert.equal(data[74], sign * 4);
    assert.doesNotThrow(() => camera.makeUniforms({ ...options, forward: [1, 0, sign * 1e-5] }));
  }
});

test('basis squared lengths reject subnormals but accept the minimum normal f32 boundary', () => {
  for (const [field, axis] of [['right', 0], ['up', 1], ['forward', 2]]) {
    for (const length of [2 ** -64, 2 ** -63 * (1 - 2 ** -23)]) {
      const vector = [0, 0, 0]; vector[axis] = length;
      assert.throws(() => camera.makeUniforms({ ...options, [field]: vector }), /normal f32 squared length/);
    }
    const vector = [0, 0, 0]; vector[axis] = 2 ** -63;
    assert.doesNotThrow(() => camera.makeUniforms({ ...options, [field]: vector }));
  }
});

test('malformed camera parameters reject rather than emitting invalid uniforms', () => {
  assert.throws(() => camera.makeUniforms());
  assert.throws(() => camera.makeUniforms(null));
  for (const field of ['width', 'height']) {
    for (const value of [0, -1, 1.5, NaN, Infinity, '640', 2 ** 23 + 1]) {
      assert.throws(() => camera.makeUniforms({ ...options, [field]: value }), undefined, field);
    }
  }
  for (const eyeOffsetX of [-1, 0.5, NaN, Infinity, '0', 2 ** 23]) {
    assert.throws(() => camera.makeUniforms({ ...options, eyeOffsetX }));
  }
  for (const fovDegrees of [0, -1, 180, 179.9999999, Infinity, NaN, '60', 1e-50]) {
    assert.throws(() => camera.makeUniforms({ ...options, fovDegrees }));
  }
  for (const phase of [-1, 5, 0.5, NaN, Infinity, '1', null]) {
    assert.throws(() => camera.makeUniforms({ ...options, phase }));
  }
  for (const rayYSign of [0, 2, NaN, '-1', null]) {
    assert.throws(() => camera.makeUniforms({ ...options, rayYSign }));
  }
  for (const field of ['right', 'up', 'forward']) {
    for (const value of [null, {}, [1, 0], [1, 0, 0, 0], [0, 0, 0], [NaN, 0, 0],
      [Infinity, 0, 0], ['1', 0, 0], [1e40, 0, 0], [1e30, 0, 0], [1e-40, 0, 0]]) {
      assert.throws(() => camera.makeUniforms({ ...options, [field]: value }), undefined, field);
    }
  }
});

test('actual closed camera WGSL validates with Naga (CPU only)', {
  skip: !process.env.AIR_WGSL_VALIDATOR && 'AIR_WGSL_VALIDATOR unavailable; no build permitted',
}, () => {
  const module = camera.wgsl + `
@group(0) @binding(0) var<storage, read_write> rays: array<vec4f>;
@compute @workgroup_size(1) fn cameraTestMain(@builtin(global_invocation_id) gid:vec3u) {
  rays[gid.x] = vec4f(terrainPrimaryPixelRay(vec2i(gid.xy)), 0.0);
}
`;
  const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], { input: module, encoding: 'utf8', timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr + result.stdout);
});
