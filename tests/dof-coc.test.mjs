import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const scope = { window: {} };
for (const file of ['wgsl-module-selector', 'ray-finish-fast-entry', 'ray-finish-entry']) {
  vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${file}.js`, import.meta.url), 'utf8'), scope);
}
const ray = scope.window.EngineShaderChunks.webgpuRay;
const selector = scope.window.EngineWgslModuleSelector;
const metadata = ray.createRayFocusMetadataWGSL();
const entry = ray.createRayFocusMetadataEntryWGSL();
const dof = ray.createRayFinishDofWGSL();
const fn = (source, name) => selector.functionRange(source, name).text;
const body = source => source.slice(source.indexOf('{') + 1, source.lastIndexOf('}'))
  .replace(/\blet\b/g, 'const');
const select = (a, b, condition) => condition ? b : a;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
// Execute generated scalar expressions; not a WGSL floating-point/GPU oracle.
const scalar = new Function('depth', 'focusDistance', 'apertureDiameter', 'focalPixels', 'rayCosine',
  'select', 'abs', 'max', 'clamp', body(fn(metadata, 'thinLensCocRadius')));
const coc = (depth, focus = 6, aperture = 0.06, focal = 400 / Math.tan(Math.PI / 3), cosine = 1) =>
  scalar(depth, focus, aperture, focal, cosine, select, Math.abs, Math.max, clamp);
const near = (a, b, tolerance = 1e-12) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);

test('generated thin lens radius has metric inverse-depth energy and a bounded far limit', () => {
  near(coc(7), 0.1649572197684645);
  assert.equal(coc(6), 0);
  assert.equal(coc(7, 6, 0), 0);
  assert.equal(coc(7, 6, 0.0001), 0);
  assert.equal(coc(0), coc(1e6));
  assert.equal(coc(-1), coc(1e6));
  near(coc(1e12), 0.5 * 0.06 * (400 / Math.tan(Math.PI / 3)) * (1 / 6 - 1e-12));
  assert.equal(coc(0.1, 6, 1, 1000), 32);
  near(coc(7, 6, 0.06, 200), 2 * coc(7, 6, 0.06, 100));
  near(coc(7, 6, 0.06, 100, 0.5), 2 * coc(7, 6, 0.06, 100, 1));
});

test('invalid focus, focal scale and cosine fail closed, including NaN', () => {
  for (const invalid of [0, -1, NaN]) {
    assert.equal(coc(7, invalid), 0);
    assert.equal(coc(7, 6, 0.06, invalid), 0);
    assert.equal(coc(7, 6, 0.06, 100, invalid), 0);
  }
  assert.equal(coc(7, 6, NaN), 0);
});

test('independent spherical-focus lens-ray projection agrees to first order off axis', () => {
  for (const slope of [[0, 0], [0.4, 0.2], [-0.7, 0.5]]) {
    const length = Math.hypot(...slope, 1);
    const r = [slope[0] / length, slope[1] / length, 1 / length];
    for (const depth of [2, 7, 30]) for (const angle of [0, 0.7, 2.1]) {
      const focus = 6, radius = 0.0002, focal = 200;
      const lens = [radius * Math.cos(angle), radius * Math.sin(angle), 0];
      // proCameraRay aims from lens to the spherical focus point focus*r.
      const v = r.map((x, i) => focus * x - lens[i]);
      const a = v.reduce((s, x) => s + x * x, 0);
      const b = v.reduce((s, x, i) => s + x * lens[i], 0);
      const c = radius * radius - depth * depth;
      const t = (-b + Math.sqrt(b * b - a * c)) / a;
      const point = v.map((x, i) => lens[i] + t * x);
      const displacement = focal * Math.hypot(point[0] / point[2] - r[0] / r[2],
        point[1] / point[2] - r[1] / r[2]);
      const predicted = coc(depth, focus, 2 * radius, focal, r[2]);
      assert.ok(Math.abs(displacement - predicted) <= predicted * 0.0002 + 1e-12);
    }
  }
});

test('metadata and all gather sites use the same pixel-aware radius wrapper', () => {
  assert.doesNotMatch(metadata + entry + dof, /3200/);
  assert.equal((metadata + dof).match(/fn proCocPixels\(/g)?.length, 1);
  const wrapper = fn(metadata, 'proCocPixels');
  assert.match(wrapper, /proScreenUv\(pixel, textureDimensions\(gbufHit0\)\)/);
  assert.match(wrapper, /inverseSqrt\(1\.0 \+ dot\(uv, uv\) \* fovScale \* fovScale\)/);
  assert.match(wrapper, /uResolution\(\)\.y \/ fovScale/);
  assert.match(wrapper, /tan\(radians\(uFov\(\)\) \* 0\.5\)/);
  assert.match(entry, /radius = proCocPixels\(depth, pixel\);/);
  assert.match(fn(dof, 'proGatherSample'), /proCocPixels\(sampleDepth, sp\)/);
  assert.match(fn(dof, 'proScreenDofColor'), /proCocPixels\(centerDepth, pixel\)/);
  assert.match(fn(dof, 'outputDofMain'), /proCocPixels\(focusDepth, pixel\)/);
});

test('sky tap and center depth use the same metric sentinel, preserving log focus encoding', () => {
  const tap = new Function('pixel', 'textureLoad', 'gbufHit0', 'select', body(fn(dof, 'proDepthAt')));
  for (const depth of [-1, 0, 1, 6, 1e6]) {
    const actual = tap(0, () => ({ w: depth }), {}, select);
    assert.equal(actual, select(1e6, depth, depth > 0));
    assert.equal(coc(actual), coc(select(1e6, depth, depth > 0)));
  }
  assert.match(fn(dof, 'proScreenDofColor'), /select\(1\.0e6, hit\.t, hit\.t > 0\.0\)/);
  assert.match(fn(metadata, 'proStoreFocus'), /log2\(min\(depth, 1\.0e12\) \+ 1\.0\)/);
});
