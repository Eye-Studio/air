import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { elideOpaquePointParent as elide } from '../tools/candidates/point-parent-elision.mjs';
import { applyLocalMonotoneRoot as transform } from '../tools/candidates/local-monotone-root.mjs';
import { createLocalMonotoneRefinementWGSL } from '../tools/candidates/local-monotone-refinement.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
// Deliberately inert: these tests check the transform, not helper numerics.
const helper = 'fn localMonotoneRefine(ro: vec3f, rd: vec3f, bracket: vec2f) -> vec2f { return vec2f(-1.0); }';
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  globalRelief: true, reliefSourceCapability: 'single-point-v3', reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, lineLighting: false, cloudTransport: false, pointSampleFusion: true };
const graph = manifest.buildSpecularTransportWGSL(ray, params);
const graphs = [graph, manifest.buildSpecularTransportWGSL(ray, { ...params, solarParentDirectionalBounds: false })];
const sources = graphs.flatMap(g => Object.entries(g.files)).filter(([, s]) => s.includes('fn pointFusionLocalTrace('))
  .map(([file, s]) => [file, elide(s, range)]);
const source = sources.find(([file]) => file === 'specular-expand.wgsl')[1];
const fn = (s, name) => range(s, name).text;
const replace = (s, name, text) => { const r = range(s, name); return s.slice(0, r.start) + text + s.slice(r.end); };

test('actual modules change only the two target functions and append the supplied helper', () => {
  assert.equal(sources.length, 6);
  for (const [file, input] of sources) {
    let output = transform(input, range, helper);
    assert.ok(output.endsWith('\n' + helper), file);
    output = output.slice('// localMonotoneRoot:tools-only-v1\n'.length, -('\n' + helper).length);
    for (const name of ['pointFusionLocalTrace', 'intersectGlobalReliefDistance']) {
      assert.notEqual(fn(output, name), fn(input, name));
      output = replace(output, name, fn(input, name));
    }
    assert.equal(output, input, 'every other byte/function is preserved: ' + file);
  }
});

test('only final PURE-core return gains the signed derivative predicate; blend remains exact', () => {
  const before = fn(source, 'pointFusionLocalTrace');
  const after = fn(transform(source, range, helper), 'pointFusionLocalTrace');
  const predicate = 'select(1.0, 2.0, derivative.y + max(abs(derivative.x), abs(derivative.y)) * 0.001 + 0.0001 * rdLen < -0.001 * rdLen)';
  assert.equal(after.split(predicate).length, 2);
  assert.equal(after.replace(predicate, '1.0'), before);
  assert.ok(after.indexOf('if (any(blendAxes))') < after.indexOf('let derivative ='));
  assert.match(after, /return vec3f\(blendERPBound, blendERPReach, 1\.0\);/);
  assert.match(after, /return vec3f\(sqrt\(1\.0 \+ slope \* slope\) \* 1\.001, reach, 0\.0\);/);
});

test('signed upper widening cannot become more negative, including asymmetric intervals', () => {
  const upper = (x, y, length) => y + Math.max(Math.abs(x), Math.abs(y)) * 0.001 + 0.0001 * length;
  for (const [x, y, length] of [[-2, -1, 1], [-100, -0.002, 1], [-1, 0, 1], [-4, -2, 3]]) {
    assert.ok(upper(x, y, length) >= y);
  }
  // The old multiplicative expression incorrectly admitted this near-threshold case.
  const x = -1, y = -0.0011, length = 1;
  assert.ok(y * 1.001 + 0.0001 * length < -0.001 * length);
  assert.ok(!(upper(x, y, length) < -0.001 * length));
});

test('Naga validates six actual modules with the real point-validity refinement helper',
  { skip: !process.env.AIR_WGSL_VALIDATOR }, t => {
    const realHelper = createLocalMonotoneRefinementWGSL();
    let count = 0;
    for (const [file, input] of sources) {
      const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
        input: transform(input, range, realHelper), encoding: 'utf8', windowsHide: true, timeout: 30000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${file}: ${result.stdout}${result.stderr}`);
      count++;
    }
    assert.equal(count, 6);
    t.diagnostic('Naga compiled six real-helper modules; no GPU dispatch or portable f32 certificate');
  });

test('one guarded attempt precedes unchanged rate and entire original fallback loop', () => {
  const before = fn(source, 'intersectGlobalReliefDistance');
  const after = fn(transform(source, range, helper), 'intersectGlobalReliefDistance');
  const declaration = '  var triedLocalRoot = false;\n';
  const attempt = after.match(/    if \(!triedLocalRoot && f > 0\.0 && trace\.w > 1\.5\) \{\n[\s\S]*?\n    \}\n/)[0];
  assert.equal(after.split(declaration).length, 2);
  assert.equal(after.split('triedLocalRoot = true;').length, 2);
  assert.equal(after.split('localMonotoneRefine(').length, 2);
  assert.match(attempt, /min\(tExit, t \+ min\(trace\.z \/ rdLen \* 0\.99, 128\.0\)\)/);
  assert.match(attempt, /localMonotoneRefine\(ro, rd, vec2f\(t, localRootEnd\)\)/);
  assert.match(attempt, /if \(localRoot\.x > t && localRoot\.x <= localRootEnd\) \{ return localRoot\.x; \}/);
  assert.ok(after.includes(attempt + '    var rate = trace.y * rdLen;'));
  assert.equal(after.replace(declaration, '').replace(attempt, ''), before);
  assert.match(after, /if \(trace\.w < 0\.5\)/);
});

test('fresh markers, unsupported flags/domains, and repeated application reject', () => {
  for (const marker of ['// pointParentElision:exact-weight-one\n',
    '// pointSampleFusion:v3-single-invocation\n', '// singlePointReliefSource:v3-parent1-no-camera\n']) {
    assert.throws(() => transform(source.replace(marker, ''), range, helper));
    assert.throws(() => transform(marker + source, range, helper));
  }
  for (const options of [{ pointSampleFusion: false }, { reliefDirectionalBounds: false, solarParentDirectionalBounds: false },
    { reliefSourceCapability: 'point-pair-v3-v4' }, { reliefSourceCapability: 'full' }]) {
    const s = manifest.buildSpecularTransportWGSL(ray, { ...params,
      ...(options.reliefSourceCapability ? { pointSampleFusion: false } : {}), ...options }).files['specular-expand.wgsl'];
    assert.throws(() => transform(s, range, helper));
  }
  assert.throws(() => transform(graph.files['specular-expand.wgsl'], range, helper));
  assert.throws(() => transform(transform(source, range, helper), range, helper));
  for (const s of [null, {}, 1, '']) assert.throws(() => transform(s, range, helper));
  assert.throws(() => transform(source, null, helper));
});

test('whole-function pins and exact ranges fail closed on policy drift', () => {
  for (const name of ['pointFusionLocalTrace', 'intersectGlobalReliefDistance',
    'pointFusionField', 'globalReliefField', 'globalReliefTraceSample']) {
    const original = fn(source, name);
    assert.throws(() => transform(replace(source, name, original.replace('{', '{\n // drift')), range, helper));
    assert.throws(() => transform(source + '\n' + original, range, helper));
    assert.throws(() => transform(replace(source, name, ''), range, helper));
  }
  const r = range(source, 'pointFusionLocalTrace');
  for (const invalid of [null, {}, { ...r, start: -1 }, { ...r, end: source.length + 1 },
    { ...r, start: r.start + 0.5 }, { ...r, end: NaN }, { ...r, text: r.text + ' ' }, range(source, 'globalReliefNormal')]) {
    assert.throws(() => transform(source, () => invalid, helper));
  }
});

test('helper must be explicit with the exact callable ABI and no function collisions', () => {
  for (const h of [undefined, null, '', helper.replace('localMonotoneRefine', 'wrong'),
    helper.replace('bracket: vec2f', 'bracket: vec3f'), helper + '\n' + helper,
    helper + '\n' + fn(source, 'globalReliefField')]) {
    assert.throws(() => transform(source, range, h));
  }
});
