import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withRayPrimaryGBuffer } from '../shaders/webgpu/ray-primary-gbuffer.mjs';
import { createOpticalFocusMotion } from '../shaders/webgpu/optical-focus-motion.mjs';

const ordinary = await loadRayTransport('glass');
const h = withRayPrimaryGBuffer(withApertureLensState(withCharacterBvhVisibility(ordinary)));
const range = h.builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false,
  cloudTransport: false, lineLighting: false };
const oldBlock = `  let characterMotion = textureLoad(gbufHit2, pixel).xy;
  let rigid = proRasterRigidFlag(textureLoad(gbufHit2, pixel).b);
  let velocity = surfaceMotionPixels(pixel, motionDepth, characterMotion, hit.isCharacter > 0.5 || rigid, hit.sphereId);`;
const newBlock = `  let opticalFocusMotion = textureLoad(opticalFocusInput, pixel, 0);
  let opticalFocusFinite = all(abs(opticalFocusMotion) <= vec4f(65504.0));
  let opticalFocusValid = opticalFocusFinite && opticalFocusMotion.z > 0.5;
  let velocity = select(vec2f(0.0), opticalFocusMotion.xy, opticalFocusValid);
  let opticalFocusUnsafe = !opticalFocusValid || opticalFocusMotion.w > 0.5;
  textureStore(opticalFocusReactive, pixel, vec4f(select(0.0, 1.0, opticalFocusUnsafe), 0.0, 0.0, 1.0));`;

for (const [label, extra] of [['Lab', {}], ['world', { worldGeometry: true }],
  ['overview', { worldGeometry: true, globalRelief: true, reliefSourceCapability: 'overview-v1' }]])
  test(`${label} optical focus preserves canonical CoC/depth and changes only the motion block`, () => {
    const p = { ...params, ...extra }, original = h.manifest.buildRayPassWGSL(h.ray, 'focusMetadata', p);
    const code = createOpticalFocusMotion({ h, params: p });
    assert.equal(h.manifest.buildRayPassWGSL(h.ray, 'focusMetadata', p), original);
    assert.match(code, /@group\(2\) @binding\(0\) var opticalFocusInput:texture_2d<f32>/);
    assert.match(code, /@group\(2\) @binding\(1\) var opticalFocusReactive:texture_storage_2d<rgba8unorm,write>/);
    const store = range(code, 'proStoreFocus').text, old = range(original, 'proStoreFocus').text;
    assert.equal(store.replace(newBlock, oldBlock), old);
    assert.doesNotMatch(store, /textureLoad\(gbufHit2|surfaceMotionPixels|hit\.roughness|hit\.emission/);
    assert.match(store, /textureStore\(focusOut, pixel, vec4f\(radius, log2\(min\(depth, 1.0e12\) \+ 1.0\), velocity\)\)/);
    const entry = range(code, 'focusMetadataMain').text, oldEntry = range(original, 'focusMetadataMain').text;
    const guard = '\n  if (any(textureDimensions(opticalFocusInput) != dims) || any(textureDimensions(opticalFocusReactive) != dims)) { return; }';
    assert.equal(entry.replace(guard, ''), oldEntry);
    assert.ok(entry.indexOf('textureDimensions(opticalFocusInput)') < entry.indexOf('let hit = loadPrimaryHit'));
    assert.ok(entry.indexOf('textureDimensions(opticalFocusReactive)') < entry.indexOf('proStoreFocus(pixel'));
    for (const name of ['thinLensCocRadius', 'proCocPixels', 'proScreenUv'])
      assert.equal(range(code, name).text, range(original, name).text, name);
    assert.doesNotMatch(code, /fn surfaceMotionPixels\(/, 'Legacy material/motion reconstruction must be unreachable');
  });

test('actual generated store policy preserves valid outside-history velocity and marks invalid/nonfinite motion reactive', () => {
  const code = createOpticalFocusMotion({ h, params }), fn = range(code, 'proStoreFocus').text;
  // Execute the real scalar control flow; substitute only WGSL vector comparison
  // and constructors with equivalent JS primitives, not an independent shader.
  const body = fn.slice(fn.indexOf('{') + 1, -1).replace(/\blet\b/g, 'const')
    .replace('all(abs(opticalFocusMotion) <= vec4f(65504.0))', 'finite(opticalFocusMotion)');
  const execute = (motion, depth = 7, radius = 2) => {
    const writes = {};
    const value = { x: motion[0], y: motion[1], z: motion[2], w: motion[3], xy: motion.slice(0, 2) };
    const run = new Function('pixel', 'hit', 'radius', 'select', 'textureLoad', 'textureStore', 'finite',
      'vec2f', 'vec4f', 'min', 'log2', 'opticalFocusInput', 'opticalFocusReactive', 'focusOut', body);
    run([0, 0], { t: depth }, radius, (a, b, condition) => condition ? b : a,
      () => value, (target, pixel, result) => { writes[target] = result; },
      v => [v.x, v.y, v.z, v.w].every(x => Number.isFinite(x) && Math.abs(x) <= 65504),
      x => [x, x], (...v) => v.flat(), Math.min, Math.log2, 'input', 'reactive', 'focus');
    return writes;
  };
  for (const [motion, velocity, reactive] of [
    [[0, 0, 1, 0], [0, 0], 0], [[2, -3, 1, 0], [2, -3], 0], [[2, -3, 1, 1], [2, -3], 1],
    [[2, -3, 0, 0], [0, 0], 1], [[2, -3, .5, 0], [0, 0], 1],
    [[NaN, 0, 1, 0], [0, 0], 1], [[0, Infinity, 1, 0], [0, 0], 1],
    [[0, 0, 1, NaN], [0, 0], 1], [[65504, -65504, 1, 0], [65504, -65504], 0],
    [[65505, 0, 1, 0], [0, 0], 1],
  ]) {
    const result = execute(motion);
    assert.deepEqual(result.focus, [2, 3, ...velocity]);
    assert.deepEqual(result.reactive, [reactive, 0, 0, 1]);
  }
  assert.equal(execute([0, 0, 1, 0], -1).focus[1], Math.log2(1000001));
});

test('namespace, group and canonical boundary drift reject without mutating the original bank', () => {
  const before = ordinary.ray.createRayFocusMetadataWGSL();
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'focusMetadata', params);
  for (const source of [canonical + '\n// opticalFocus collision',
    canonical + '\n@group(2) @binding(0) var<uniform> occupied:vec4u;',
    canonical.replace('let characterMotion = textureLoad(gbufHit2, pixel).xy;', 'let characterMotion = vec2f(0.0);'),
    canonical.replace('  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }', '  if (false) { return; }')]) {
    const local = { ...h, manifest: { ...h.manifest, buildRayPassWGSL: () => source } };
    assert.throws(() => createOpticalFocusMotion({ h: local, params }));
  }
  assert.equal(ordinary.ray.createRayFocusMetadataWGSL(), before);
  assert.equal(ordinary.window.EngineShaderChunks.webgpuRay, ordinary.ray);
});
