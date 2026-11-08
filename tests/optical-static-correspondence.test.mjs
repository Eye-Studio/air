import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { createOpticalCentralGuide } from '../shaders/webgpu/optical-central-guide.mjs';
import { createExactStaticOpticalGuide } from '../shaders/webgpu/optical-static-correspondence.mjs';
import { profiles } from '../native/tools/export-aperture-direct.mjs';

const ordinary = await loadRayTransport('glass');
const h = withApertureLensState(withCharacterBvhVisibility(ordinary)), range = h.builder.functionRange;
const names = code => [...code.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
for (const { id, params } of profiles) test(`${id}: only identity/reset and previous-point selections change`, () => {
  const original = createOpticalCentralGuide({ h, params }), source = createExactStaticOpticalGuide({ h, params });
  assert.equal(createOpticalCentralGuide({ h, params }), original);
  assert.deepEqual(names(source), names(original));
  for (const name of names(original)) {
    let fn = range(source, name).text;
    if (name === 'traceCharacter') fn = fn.replace('\n  opticalExactStatic = false;', '');
    if (name === 'opticalPreviousPoint') {
      const start = fn.indexOf('\n  // Previous header, indices and all three finite vertices were checked above.');
      const end = fn.indexOf('  let previous=p[0]*', start);
      assert.ok(start >= 0 && end > start); fn = fn.slice(0, start) + fn.slice(end);
    }
    if (['opticalMotionForHit', 'opticalGuideForHit'].includes(name))
      fn = fn.replace('\n    if(opticalExactStatic){previous=current;}', '');
    assert.equal(fn, range(original, name).text, name);
  }
  assert.equal(source.replace('var<private> opticalExactStatic:bool;\n', '').match(/@group[^;]+;/g).join('\n'),
    original.match(/@group[^;]+;/g).join('\n'));
  assert.equal(range(source, 'apertureVisibilityMain').text, range(original, 'apertureVisibilityMain').text);
  assert.match(range(source, 'apertureQuantizedStateLens').text, /return vec2f\(0\.0\)/);
  if (params.globalRelief) assert.match(source, /@binding\(18\)[^;]*globalRelief/);
});

test('previous packet provenance and all nine current words are guarded before reads; reset precedes every early return', () => {
  const source = createExactStaticOpticalGuide({ h, params: profiles[0].params });
  const fn = range(source, 'opticalPreviousPoint').text;
  const identity = fn.indexOf('opticalExactStatic=true');
  assert.ok(fn.indexOf('opticalPreviousGeometry[7]!=opticalMotionFrame.y') < identity);
  assert.ok(fn.indexOf('opticalPreviousGeometry[8]!=opticalMotionFrame.z') < identity);
  assert.ok(fn.indexOf('any(ids>=vec3u(vertices))') < identity);
  assert.ok(fn.indexOf('if(!all(abs(p[i])<=vec3f(1e30)))') < identity);
  const call = fn.indexOf('qaCharacterTriPos(i32(triangle)'); assert.ok(call > identity);
  for (const guard of ['opticalExactBaseValue>=0.0', 'opticalExactBaseValue<=2147483520.0',
    'floor(opticalExactBaseValue)==opticalExactBaseValue', 'opticalExactSize<=2147483647u',
    'opticalExactBase<=opticalExactSize', 'opticalExactRemaining>=16u', 'triangle<=(opticalExactRemaining-16u)/16u'])
    assert.ok(fn.indexOf(guard) >= 0 && fn.indexOf(guard) < call, guard);
  assert.match(fn, /for\(var i=0u;i<3u;i\+\+\)/);
  assert.match(fn, /all\(bitcast<vec3u>\(p\[i\]\)==bitcast<vec3u>\(qaCharacterTriPos/);
  const trace = range(source, 'traceCharacter').text;
  assert.ok(trace.indexOf('opticalExactStatic = false;') < trace.indexOf('return hit;'));
  assert.equal((trace.match(/qaCharacterNearest\(/g) ?? []).length, 1);
  assert.doesNotMatch(fn, /epsilon|distance\(|pose.*==|normalize\(/i);
});

test('independent word identity policy rejects any changed vertex and preserves signed-zero distinctions', () => {
  const positions = new Float32Array([0, 0, 4, 1, 0, 4, 0, 1, 4]);
  const previousWords = new Uint32Array(positions.buffer).slice();
  const identical = (a, b) => a.length === 9 && b.length === 9 && a.every((v, i) => v === b[i]);
  assert.equal(identical(previousWords, previousWords.slice()), true);
  for (let i = 0; i < 9; i++) { const changed = previousWords.slice(); changed[i] ^= 1; assert.equal(identical(previousWords, changed), false); }
  const minusZero = previousWords.slice(); minusZero[0] = 0x80000000;
  assert.equal(identical(previousWords, minusZero), false);
  const current = [0, 0, 4], baryReconstruction = [1e-7, 0, 4];
  const select = exact => exact ? current : baryReconstruction;
  const project = (point, cameraX) => (point[0] - cameraX) / point[2];
  const velocity = (exact, previousCameraX) => project(current, 0) - project(select(exact), previousCameraX);
  assert.equal(velocity(true, 0), 0);
  assert.notEqual(velocity(false, 0), 0);
  assert.notEqual(velocity(true, .1), 0, 'Actual camera motion must not be zeroed');
});

test('scoped bank aliases are not mutated and namespace/source drift rejects', () => {
  const params = profiles[0].params, before = ordinary.ray.createRayCharacterWGSL();
  createExactStaticOpticalGuide({ h, params });
  assert.equal(ordinary.ray.createRayCharacterWGSL(), before);
  assert.equal(ordinary.window.EngineShaderChunks.webgpuRay, ordinary.ray);
  for (const target of ['traceCharacter', 'opticalPreviousPoint', 'opticalMotionForHit', 'opticalGuideForHit']) {
    const bad = { ...h, builder: { ...h.builder, functionRange(code, name) {
      const r = range(code, name);
      if (name !== target) return r;
      const needle = target === 'traceCharacter' ? '  opticalPreviousCharacter = vec4f(0.0);'
        : target === 'opticalPreviousPoint' ? '  let previous=p[0]*(1.0-bary.x-bary.y)+p[1]*bary.x+p[2]*bary.y;'
          : 'previous=opticalPreviousCharacter.xyz;';
      return { ...r, text: r.text.replace(needle, '// changed anchor') };
    } } };
    assert.throws(() => createExactStaticOpticalGuide({ h: bad, params }), /drift/);
  }
});
