import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {
  createDiffuseSkyFieldWGSL, createDiffuseSkyFieldBakeWGSL, diffuseSkyFieldDirection,
  diffuseSkyFieldCoordinates, diffuseSkyFieldSample,
} from '../shaders/webgpu/diffuse-sky-field.mjs';

const east = [1, 0, 0], up = [0, 1, 0], north = [0, 0, 1];
const size = [16, 9];
const close = (actual, expected, tolerance = 1e-11) => {
  actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < tolerance,
    `${actual} != ${expected}`));
};
const directionAt = (x, y, dimensions = size) => {
  const phi = 2 * Math.PI * x / dimensions[0];
  const mu = (y / (dimensions[1] - 1)) ** 2;
  const r = Math.sqrt(1 - mu * mu);
  return [r * Math.cos(phi), mu, r * Math.sin(phi)];
};
const sample = (load, direction, dimensions = size) =>
  diffuseSkyFieldSample(dimensions, load, direction, east, up, north);

test('factory exports only resource-free functions and explicit lower-domain contract', () => {
  const source = createDiffuseSkyFieldWGSL();
  assert.equal(source, createDiffuseSkyFieldWGSL());
  assert.match(source, /fn diffuseSkyFieldDirection\(texel: vec2u, size: vec2u/);
  assert.match(source, /fn diffuseSkyFieldSample\(field: texture_2d<f32>/);
  assert.equal((source.match(/textureLoad\(/g) || []).length, 4);
  assert.doesNotMatch(source, /@group|@binding|\bsampler\b|textureSample/);
  assert.match(source, /MUST use their exact atmosphere fallback/);
  assert.match(source, /if \(mu < 0\.0\) \{ return vec3f\(0\.0\); \}/);
});

test('node mapping is horizon biased, unit length, and invertible away from pole', () => {
  for (let y = 0; y < size[1]; y++) {
    for (let x = 0; x < size[0]; x++) {
      const direction = diffuseSkyFieldDirection([x, y], size, east, up, north);
      close(direction, directionAt(x, y));
      close([Math.hypot(...direction), direction[1]], [1, (y / 8) ** 2]);
      if (y < 8) close(diffuseSkyFieldCoordinates(direction, size, east, up, north), [x, y]);
    }
  }
});

test('sampling recovers node identity including horizon and duplicated zenith', () => {
  const load = (x, y) => y === 8 ? [7, 8, 9] : [x, y, x + y];
  for (let y = 0; y < size[1]; y++) {
    for (let x = 0; x < size[0]; x++) {
      close(sample(load, directionAt(x, y)), load(x, y));
    }
  }
  close(diffuseSkyFieldCoordinates(up, size, east, up, north), [0, 8]);
});

test('bilinear seam wraps last column to first, continuously on both sides', () => {
  const load = (x, y) => [x, y, 2 * x + y];
  close(sample(load, directionAt(15.75, 2.5)), [3.75, 2.5, 10]);
  const epsilon = 1e-9;
  const left = sample(load, directionAt(-epsilon, 3));
  const right = sample(load, directionAt(epsilon, 3));
  close(left, right, 1e-7);
  close(sample(load, directionAt(16.25, 3)), sample(load, directionAt(0.25, 3)));
});

test('constant radiance is preserved across hemisphere including poles', () => {
  const value = [0.125, 4.5, 100];
  for (const dimensions of [size, [1, 2], [1, 9]]) {
    for (const x of [0, 0.1, 0.5, 0.99]) {
      for (const y of [0, 0.1, 0.5, 1]) {
        close(sample(() => value, directionAt(x * dimensions[0], y * (dimensions[1] - 1), dimensions), dimensions), value);
      }
    }
  }
});

test('linear fields in node coordinates interpolate exactly away from periodic seam', () => {
  const load = (x, y) => [2 * x + 3 * y + 1, 5 - x + y, 4 * y];
  for (const [x, y] of [[0.25, 0.1], [4.75, 3.5], [14.9, 7.75]]) {
    close(sample(load, directionAt(x, y)), load(x, y));
  }
});

test('lower hemisphere rejects before any texture load, horizon remains represented', () => {
  for (const mu of [-1, -0.5, -Number.EPSILON]) {
    const direction = [Math.sqrt(1 - mu * mu), mu, 0];
    assert.equal(diffuseSkyFieldCoordinates(direction, size, east, up, north), null);
    close(sample(() => assert.fail('out-of-domain load'), direction), [0, 0, 0]);
  }
  close(sample(() => [1, 2, 3], east), [1, 2, 3]);
});

test('rotated frame preserves mapping and bilinear interpolation; pole rows clamp', () => {
  const e = [0, 0, 1], u = [1, 0, 0], n = [0, 1, 0];
  const load = (x, y) => {
    assert.ok(x >= 0 && x < size[0] && y >= 0 && y < size[1]);
    return [y, y * 2, y * 3];
  };
  const direction = diffuseSkyFieldDirection([5, 3], size, e, u, n);
  close(diffuseSkyFieldCoordinates(direction, size, e, u, n), [5, 3]);
  close(diffuseSkyFieldSample(size, load, direction, e, u, n), [3, 6, 9]);
  close(diffuseSkyFieldSample(size, load, u, e, u, n), [8, 16, 24]);
  // A rounded dot product can slightly exceed one even with unit inputs.
  close(sample(load, [0, 1 + Number.EPSILON, 0]), [8, 16, 24]);
});

const transport = loadRayTransport('glass');
async function bakeInputs() {
  const h = await transport;
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', {
    maxSpheres: 32, worldGeometry: true, primaryWater: false, orbitalGeometry: false,
    globalRelief: false, cloudTransport: false, lineLighting: false,
    pointDiffuseSky: true, physicalIndirect: true, pruneStageFunctions: false,
  });
  const selector = h.window.EngineWgslModuleSelector;
  return { canonical, selector, selectStageModuleSource: selector.selectStageModuleSource };
}

test('shared resource-free helper remains receipt-byte-identical', () => {
  assert.equal(createHash('sha256').update(createDiffuseSkyFieldWGSL()).digest('hex'),
    '532153a9f084e7fe868c7e4e059b28799b35c799762963652fa71143552dc4ad');
});

test('production bake selects actual canonical atmosphere with qualified resource ABI', async () => {
  const { canonical, selector, selectStageModuleSource } = await bakeInputs();
  const code = createDiffuseSkyFieldBakeWGSL({ canonical, selectStageModuleSource });
  assert.equal(code, createDiffuseSkyFieldBakeWGSL({ canonical, selectStageModuleSource }));
  for (const name of ['getDiffuseSkyColorAt', 'integrateAtmosphereSegmentAt', 'heightAboveGravityBody']) {
    assert.equal(selector.functionRange(code, name).text, selector.functionRange(canonical, name).text, name);
  }
  assert.equal(selector.functionRange(code, 'diffuseSkyFieldDirection').text,
    selector.functionRange(createDiffuseSkyFieldWGSL(), 'diffuseSkyFieldDirection').text);
  assert.match(code, /struct HouseSkyFieldConfig \{ origin:vec4f, east:vec4f, up:vec4f, north:vec4f \}/);
  assert.match(code, /@group\(1\) @binding\(12\) var houseSkyFieldWrite:texture_storage_2d<rgba32float,write>;/);
  assert.match(code, /@group\(1\) @binding\(13\) var<uniform> houseSkyFieldConfig:HouseSkyFieldConfig;/);
  assert.equal((code.match(/@group\(1\)/g) ?? []).length, 2);
  assert.match(code, /@compute @workgroup_size\(8,8\) fn bakeHouseSkyField/);
  assert.match(code, /if\(any\(id.xy>=size\)\)\{return;\}/);
  assert.match(code, /getDiffuseSkyColorAt\(houseSkyFieldConfig.origin.xyz,rd\)/);
  assert.doesNotMatch(code, /fn diffuseSkyFieldSample\(|fn main\(/);
});

test('bake fails closed for unknown, referenced or changed MRT declarations', async () => {
  const { canonical, selectStageModuleSource } = await bakeInputs();
  const selected = createDiffuseSkyFieldBakeWGSL({ canonical, selectStageModuleSource });
  const known = '@group(1) @binding(0) var gbufHit0: texture_storage_2d<rgba32float,write>;\n';
  assert.equal(createDiffuseSkyFieldBakeWGSL({ canonical,
    selectStageModuleSource: () => known + selected }), selected);
  for (const [addition, expected] of [
    [known.replace('gbufHit0', 'unknownTarget'), /Unknown bake MRT/],
    [known + 'fn badReference(){textureStore(gbufHit0,vec2i(0),vec4f(0.0));}\n', /Referenced bake MRT/],
    [known.replace('var gbufHit0:', 'var  gbufHit0:'), /Unexpected bake group1 binding/],
    ['@group(1) @binding(14) var<uniform> extra:vec4f;\n', /Unexpected bake group1 binding/],
  ]) {
    assert.throws(() => createDiffuseSkyFieldBakeWGSL({ canonical,
      selectStageModuleSource: () => addition + selected }), expected);
  }
});

test('bake rejects missing inputs or a selector without the bake entry', () => {
  for (const options of [undefined, {}, { canonical: '', selectStageModuleSource() {} },
    { canonical: 'source' }, { canonical: 1, selectStageModuleSource() {} }]) {
    assert.throws(() => createDiffuseSkyFieldBakeWGSL(options), /Canonical WGSL/);
  }
  for (const output of [null, '', 'fn unrelated() {}']) {
    assert.throws(() => createDiffuseSkyFieldBakeWGSL({ canonical: 'source',
      selectStageModuleSource: () => output }), /no bake entry/);
  }
});
