import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { window: {} };
const load = name => vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${name}.js`, import.meta.url), 'utf8'), context);
// Load consumer first: the shared helper must be resolved when called, not registered.
load('ray-dof-prefilter');
const ray = context.window.EngineShaderChunks.webgpuRay;
assert.throws(() => ray.createRayDofPrefilterWGSL(), /Shared thin lens/);
load('ray-finish-fast-entry');
const source = ray.createRayDofPrefilterWGSL();
const pure = ray.createThinLensCocWGSL();
const scalar = new Function('depth', 'focusDistance', 'apertureDiameter', 'focalPixels', 'rayCosine',
  'select', 'abs', 'max', 'clamp', pure.slice(pure.indexOf('{') + 1, pure.lastIndexOf('}')).replace(/\blet\b/g, 'const'));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = x => { const t = clamp(x - 0.5, 0, 1); return t * t * (3 - 2 * t); };

// CPU specification oracle using the actual shared scalar CoC body. It is not GPU validation.
function oracle({ rect, out = [0, 0], lens = [1, 6, 1, 400], sample }) {
  const near = [0, 0, 0, 0], far = [0, 0, 0, 0], radii = [0, 0], coordinates = [];
  for (let i = 0; i < 4; i++) {
    const x = Math.min(out[0] * 2 + (i & 1), rect[2] - 1);
    const y = Math.min(out[1] * 2 + (i >> 1), rect[3] - 1);
    coordinates.push([rect[0] + x, rect[1] + y]);
    const { depth: raw, color } = sample(rect[0] + x, rect[1] + y);
    const depth = raw > 0 ? raw : 1e6;
    const uv = [(x + 0.5 - rect[2] * 0.5) / lens[3], (y + 0.5 - rect[3] * 0.5) / lens[3]];
    const cosine = 1 / Math.sqrt(1 + (uv[0] ** 2 + uv[1] ** 2) * lens[2] ** 2);
    const radius = scalar(depth, lens[1], lens[0], lens[3] / lens[2], cosine,
      (a, b, c) => c ? b : a, Math.abs, Math.max, clamp);
    const coverage = smooth(radius), index = depth < lens[1] ? 0 : 1;
    const layer = index === 0 ? near : far;
    for (let c = 0; c < 3; c++) layer[c] += color[c] * coverage / 4;
    layer[3] += coverage / 4;
    radii[index] = Math.max(radii[index], radius);
  }
  return { near, far, radii, coordinates };
}

test('factory reuses shared CoC exactly, with bounded standalone ABI and no scene closure', () => {
  assert.ok(source.startsWith(pure));
  assert.equal((source.match(/fn thinLensCocRadius\(/g) || []).length, 1);
  assert.match(source, /inputRect: vec4u,\s*outputRect: vec4u,\s*lens: vec4f/);
  for (let i = 0; i <= 5; i++) assert.equal((source.match(new RegExp(`@group\\(0\\) @binding\\(${i}\\)`, 'g')) || []).length, 1);
  assert.match(source, /sourceDepth: texture_storage_2d<rgba32float, read>/);
  assert.match(source, /sourceColor: texture_2d<f32>/);
  assert.equal((source.match(/texture_storage_2d<rgba16float, write>/g) || []).length, 3);
  assert.match(source, /@compute @workgroup_size\(8, 8\)/);
  assert.match(source, /i < 4u/);
  assert.doesNotMatch(source, /traceScene|intersectGravityBody|uCamPos|textureSample|3200/);
});

test('mixed 2x2 keeps premultiplied HDR energy and separate signed layers', () => {
  const result = oracle({ rect: [0, 0, 2, 2], sample: (x, y) => ({ depth: y ? 20 : 2, color: [8, 4, 2] }) });
  assert.deepEqual(result.near, [4, 2, 1, 0.5]);
  assert.deepEqual(result.far, [4, 2, 1, 0.5]);
  assert.ok(result.radii.every(x => x > 1.5));
  assert.match(source, /vec4f\(color \* coverage, coverage\) \* 0\.25/);
  assert.match(source, /if \(depth < frame.lens.y\)/);
  assert.match(source, /vec4f\(radii, 0\.0, 0\.0\)/);
});

test('focused samples and zero aperture contribute no layer coverage; misses belong to far', () => {
  for (const lens of [[1, 6, 1, 400], [0, 6, 1, 400]]) {
    const result = oracle({ rect: [0, 0, 2, 2], lens, sample: () => ({ depth: 6, color: [20, 2, 1] }) });
    assert.deepEqual(result.near, [0, 0, 0, 0]); assert.deepEqual(result.far, [0, 0, 0, 0]);
  }
  const sky = oracle({ rect: [0, 0, 2, 2], sample: () => ({ depth: -1, color: [12, 3, 1] }) });
  assert.deepEqual(sky.near, [0, 0, 0, 0]); assert.deepEqual(sky.far, [12, 3, 1, 1]);
  assert.match(source, /smoothstep\(0\.5, 1\.5, radius\)/);
});

test('transition coverage is premultiplied, not normalized back to opaque', () => {
  const result = oracle({ rect: [0, 0, 1, 1], lens: [0.015, 6, 1, 400],
    sample: () => ({ depth: 2, color: [8, 4, 2] }) });
  for (const [i, expected] of [4, 2, 1, 0.5].entries())
    assert.ok(Math.abs(result.near[i] - expected) < 1e-12);
  assert.deepEqual(result.far, [0, 0, 0, 0]);
});

test('odd eye edges replicate only active input pixels and output guards preserve tails', () => {
  const result = oracle({ rect: [7, 3, 3, 1], out: [1, 0], sample: (x, y) => {
    assert.equal(x, 9); assert.equal(y, 3); return { depth: 2, color: [2, 1, 0] };
  } });
  assert.deepEqual(result.coordinates, [[9, 3], [9, 3], [9, 3], [9, 3]]);
  assert.deepEqual(result.near, [2, 1, 0, 1]);
  assert.match(source, /gid\.z != 0u \|\| any\(gid.xy >= frame.outputRect.zw\)/);
  assert.match(source, /min\(gid.xy \* 2u \+ vec2u\(i & 1u, i >> 1u\), frame.inputRect.zw - vec2u\(1u\)\)/);
  assert.match(source, /frame.outputRect.xy \+ gid.xy/);
  assert.match(source, /frame.outputRect.zw != \(frame.inputRect.zw \+ vec2u\(1u\)\) \/ 2u/);
});
