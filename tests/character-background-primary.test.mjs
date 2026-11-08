import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { withCharacterBackgroundPrimary } from '../shaders/webgpu/character-background-primary.mjs';

const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass')));
const bg = withCharacterBackgroundPrimary(h);
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, cloudTransport: false,
  primarySkyDeferred: false, lineLighting: false };
const old = 'fn uCharacterPrimaryVisible() -> f32 { return u.cameraUp.w; }';
const peeled = 'fn uCharacterPrimaryVisible() -> f32 { return 0.0; }';

test('scoped manifest aliases leave shader factories, full BVH and shadow APIs untouched', () => {
  assert.notEqual(bg, h); assert.notEqual(bg.window, h.window); assert.notEqual(bg.manifest, h.manifest);
  assert.equal(bg.window.EngineRayPassManifest, bg.manifest); assert.equal(h.window.EngineRayPassManifest, h.manifest);
  assert.equal(bg.ray, h.ray); assert.equal(bg.window.EngineShaderChunks, h.window.EngineShaderChunks);
  assert.equal(bg.window.EngineDirectTransportBuilder, h.window.EngineDirectTransportBuilder);
  assert.equal(bg.characterVisibility, h.characterVisibility); assert.equal(bg.opticalLensStateABI, h.opticalLensStateABI);
  assert.equal(bg.ray.createRayCharacterWGSL(), h.ray.createRayCharacterWGSL());
  for (const key of Object.keys(h.manifest)) if (key !== 'buildRayPassWGSL') assert.equal(bg.manifest[key], h.manifest[key]);
});

for (const lineLighting of [false, true]) test(`only selected primary getter changes, lineLighting=${lineLighting}`, () => {
  const p = { ...params, lineLighting };
  const canonical = h.manifest.buildRayPassWGSL(h.ray, 'apertureVisibility', p);
  const source = bg.manifest.buildRayPassWGSL(bg.ray, 'apertureVisibility', p);
  assert.equal(source.replace(peeled, old), canonical); assert.equal(source.split(peeled).length, 2);
  assert.equal(h.manifest.buildRayPassWGSL(h.ray, 'apertureVisibility', p), canonical);
  for (const pass of ['trace', 'focusMetadata', 'outputResolved'])
    assert.equal(bg.manifest.buildRayPassWGSL(bg.ray, pass, p), h.manifest.buildRayPassWGSL(h.ray, pass, p));
  const features = { reflections: true, glossy: true };
  const baseGraph = createApertureTransportGraph({ h, params: p, features });
  const bgGraph = createApertureTransportGraph({ h: bg, params: p, features });
  assert.equal(bgGraph.primary.replace(peeled, old), baseGraph.primary);
  assert.equal(bgGraph.centerPrimary.replace(peeled, old), baseGraph.centerPrimary);
  assert.deepEqual(bgGraph.roles, baseGraph.roles, 'All Direct/Specular/Glossy sources and ABI stay exact');
});

test('unsupported or ambiguous primary parameters, missing prerequisites and double wrapping reject', () => {
  for (const key of ['worldGeometry', 'primaryWater', 'cloudTransport', 'primarySkyDeferred']) {
    for (const value of [true, undefined, 0, null])
      assert.throws(() => bg.manifest.buildRayPassWGSL(bg.ray, 'apertureVisibility', { ...params, [key]: value }), /dry Lab/);
  }
  for (const value of [undefined, null, 0, 1, 'false'])
    assert.throws(() => bg.manifest.buildRayPassWGSL(bg.ray, 'apertureVisibility', { ...params, lineLighting: value }), /dry Lab/);
  assert.throws(() => withCharacterBackgroundPrimary({ ...h, characterVisibility: null }), /full-BVH/);
  assert.throws(() => withCharacterBackgroundPrimary({ ...h, opticalLensStateABI: null }), /full-BVH/);
  assert.throws(() => withCharacterBackgroundPrimary(bg), /full-BVH/);
});

test('header and selected-source getter drift or duplicate anchors fail closed', () => {
  assert.throws(() => withCharacterBackgroundPrimary({ ...h, ray: { ...h.ray,
    createRayHeaderWGSL: (...args) => h.ray.createRayHeaderWGSL(...args).replace(old, peeled) } }), /header drift/);
  for (const change of [source => source.replace(old, peeled), source => source + '\n' + old]) {
    const bad = withCharacterBackgroundPrimary({ ...h, manifest: { ...h.manifest,
      buildRayPassWGSL: (...args) => change(h.manifest.buildRayPassWGSL(...args)) } });
    assert.throws(() => bad.manifest.buildRayPassWGSL(h.ray, 'apertureVisibility', params), /getter drift/);
  }
});
