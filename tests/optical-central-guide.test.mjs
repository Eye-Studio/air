import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createOpticalMotionPrimary } from '../shaders/webgpu/optical-primary-motion.mjs';
import { createOpticalCentralGuide } from '../shaders/webgpu/optical-central-guide.mjs';
import { createOpticalGuideNormalWGSL } from '../shaders/webgpu/optical-guide-normal.mjs';
import { profiles } from '../native/tools/export-aperture-direct.mjs';

const ordinary = await loadRayTransport('glass'), h = withApertureLensState(withCharacterBvhVisibility(ordinary));
const range = h.builder.functionRange;
test('normal history packs only Hit0.xyz and literal zero alpha after complete dimension guards', () => {
  const code = createOpticalGuideNormalWGSL();
  assert.match(code, /@group\(0\) @binding\(0\) var hit:texture_2d<f32>/);
  assert.match(code, /@group\(0\) @binding\(1\) var normal:texture_storage_2d<rgba16float,write>/);
  assert.match(code, /id.z!=0u\|\|any\(id.xy>=dims\)\|\|any\(textureDimensions\(hit\)!=dims\)/);
  assert.match(code, /textureStore\(normal,p,vec4f\(textureLoad\(hit,p,0\).xyz,0.0\)\)/);
  assert.ok(code.indexOf('textureDimensions(hit)!=dims') < code.indexOf('textureLoad(hit'));
  assert.doesNotMatch(code, /\.w\b|\.a\b|lens|depth\s*[+*=]/);
  assert.equal((code.match(/textureLoad\(/g) ?? []).length, 1);
});
for (const { id, params } of profiles) test(`${id} central guide preserves primary/motion math and relief ABI`, () => {
  const base = createOpticalMotionPrimary({ h, params }), code = createOpticalCentralGuide({ h, params });
  assert.equal(createOpticalMotionPrimary({ h, params }), base);
  assert.equal(range(code, 'apertureQuantizedStateLens').text,
    'fn apertureQuantizedStateLens(lens:vec2f)->vec2f{return vec2f(0.0);}');
  assert.match(code, /@group\(1\) @binding\(5\) var opticalGuideOut:texture_storage_2d<rgba32float,write>/);
  assert.match(code, /@group\(3\) @binding\(2\) var<storage,read> opticalPreviousGeometry/);
  const entry = range(code, 'apertureVisibilityMain').text;
  const publication = '\n  textureStore(opticalGuideOut,pixel,opticalGuideForHit(stateHit,origin,direction));';
  assert.equal(entry.replace(publication, ''), range(base, 'apertureVisibilityMain').text);
  assert.ok(entry.indexOf('opticalGuideForHit(stateHit,origin,direction)') > entry.indexOf('stateHit = traceScene'));
  assert.match(entry, /select\(0.0, 1.0, any\(stateLens != vec2f\(0.0\)\)\)/);
  for (const m of base.matchAll(/\bfn\s+(\w+)\s*\(/g))
    if (!['apertureQuantizedStateLens', 'apertureVisibilityMain'].includes(m[1]))
      assert.equal(range(code, m[1]).text, range(base, m[1]).text, m[1]);
  assert.equal(range(code, 'thinLensCocRadius').text, range(h.ray.createThinLensCocWGSL(), 'thinLensCocRadius').text);
  if (params.globalRelief) {
    assert.deepEqual(code.match(/@group\(0\)\s*@binding\(18\)[^;]*;/g), base.match(/@group\(0\)\s*@binding\(18\)[^;]*;/g));
    assert.match(code, /@binding\(18\)[^;]*globalRelief/);
  }
});

test('actual scalar guide body handles sky, invalid rays, signed CoC and policy-gated previous positions', () => {
  const code = createOpticalCentralGuide({ h, params: profiles[0].params });
  const fn = range(code, 'opticalGuideForHit').text;
  let body = fn.slice(fn.indexOf('{') + 1, -1).replace(/\blet\b/g, 'const').replace(/\bvar\b/g, 'let').replace(/\b(\d+)u\b/g, '$1');
  body = body.replace('all(abs(ro)<=vec3f(1e30))', 'finite(ro)').replace('all(abs(rd)<=vec3f(1e30))', 'finite(rd)')
    .replace('f32(sphereCount())', 'sphereCount()')
    .replace('ro+rd*hit.t', 'ro.map((v,i)=>v+rd[i]*hit.t)')
    .replace('previous+=spherePrevCenterOffset(hit.sphereId)', 'previous=previous.map((v,i)=>v+spherePrevCenterOffset(hit.sphereId)[i])')
    .replace('current-uCamPos()', 'current.map((v,i)=>v-uCamPos()[i])')
    .replace('previous-motionPrevCamPos()', 'previous.map((v,i)=>v-motionPrevCamPos()[i])');
  const coc = range(code, 'thinLensCocRadius').text;
  const cocFunction = new Function('depth', 'focusDistance', 'apertureDiameter', 'focalPixels', 'rayCosine',
    'abs', 'min', 'max', 'clamp', 'select', coc.slice(coc.indexOf('{') + 1, -1));
  const run = new Function('hit', 'ro', 'rd', 'abs', 'dot', 'finite', 'vec4f', 'select', 'max', 'tan', 'radians',
    'uCamForward', 'uResolution', 'uFov', 'uFocusDist', 'uAperture', 'thinLensCocRadius', 'opticalMotionEnabled',
    'opticalPreviousCharacter', 'opticalMotionFrame', 'sphereCount', 'spherePrevCenterOffset', 'uCamPos',
    'motionPrevCamPos', 'motionPrevForward', body);
  const evaluate = ({ hit = {}, ro = [0, 0, 0], rd = [0, 0, 1], enabled = true, flags = 7,
    previousCharacter = { xyz: [0, 0, 3], w: 1 } } = {}) => run(
    { t: 5, isCharacter: 0, sphereId: -1, ...hit }, ro, rd, Math.abs,
    (a, b) => a.reduce((s, v, i) => s + v * b[i], 0), a => a.every(v => Number.isFinite(v) && Math.abs(v) <= 1e30),
    (...v) => v.length === 1 ? Array(4).fill(v[0]) : v.flat(), (a, b, c) => c ? b : a,
    Math.max, Math.tan, x => x * Math.PI / 180, () => [0, 0, 1], () => ({ x: 96, y: 64 }), () => 60, () => 6, () => .06,
    (...args) => cocFunction(...args, Math.abs, Math.min, Math.max, (v, a, b) => Math.min(b, Math.max(a, v)), (a, b, c) => c ? b : a),
    () => enabled, previousCharacter, { w: flags }, () => 32, () => [0, 0, -1], () => [0, 0, 0], () => [0, 0, 1], () => [0, 0, 1]);
  const ordinary = evaluate(); assert.equal(ordinary[0], 5); assert.equal(ordinary[1], 4); assert.equal(ordinary[3], 2); assert.ok(ordinary[2] < 0);
  const sky = evaluate({ hit: { t: -1 } }); assert.deepEqual([sky[0], sky[1], sky[3]], [0, 0, 0]); assert.ok(sky[2] > 0);
  assert.equal(evaluate({ hit: { t: 8 } })[2] > 0, true);
  const character = evaluate({ hit: { isCharacter: 1 } }); assert.deepEqual([character[0], character[1], character[3]], [5, 2, 1]);
  assert.equal(evaluate({ hit: { isCharacter: 1 }, previousCharacter: { xyz: [0, 0, 3], w: 0 } })[1], 0);
  assert.deepEqual(evaluate({ hit: { sphereId: 4 } }).filter((v, i) => i !== 2), [5, 3, 7]);
  for (const control of [{ enabled: false }, { flags: 1 }, { hit: { sphereId: 4 }, flags: 3 }]) assert.equal(evaluate(control)[1], 0);
  for (const control of [{ hit: { t: NaN } }, { rd: [0, 0, -1] }, { ro: [Infinity, 0, 0] }])
    assert.deepEqual(evaluate(control), [-1, -1, -1, -1]);
});

test('ordinary bank remains unchanged and source namespace/nearest drift rejects', () => {
  const original = ordinary.ray.createRayCharacterWGSL();
  for (const patch of [source => source + '\n// opticalGuide collision',
    source => source.replace('  let i = i32(triHit.w);', '  let i = 0;')]) {
    const local = { ...h, ray: { ...h.ray, createRayCharacterWGSL: () => patch(h.ray.createRayCharacterWGSL()) } };
    assert.throws(() => createOpticalCentralGuide({ h: local, params: profiles[0].params }));
  }
  assert.equal(ordinary.ray.createRayCharacterWGSL(), original);
  assert.equal(ordinary.window.EngineShaderChunks.webgpuRay, ordinary.ray);
});
