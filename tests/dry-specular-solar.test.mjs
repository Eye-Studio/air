import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { applyDrySpecularSolarSource as applySource, applyDrySpecularSolarGraph as applyGraph } from '../tools/candidates/dry-specular-solar.mjs';

const { manifest, ray, builder, window: host } = await loadRayTransport('specular');
const range = builder.functionRange, selector = host.EngineWgslModuleSelector;
const select = selector.selectStageModuleSource, file = 'specular-solar-lighting.wgsl';
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, lineLighting: false };
const graph = manifest.buildSpecularTransportWGSL(ray, params), source = graph.files[file];
const changed = applyGraph(graph, range, select), output = changed.files[file];

// Independent false-branch oracle: do not derive it using transform anchors.
const FALSE_BODY = `fn specularSolarLight(leaf: SpecularContinuationLeaf, waterMode: bool) -> vec3f {
  var mainShadows = 1.0;
  var reflectionShadows = 1.0;
    if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }
    if (!(leaf.useShaded > 0.5)) { return leaf.hit.color; }
    mainShadows = select(u.flags1.z, 0.0, leaf.hit.isGravityBody > 0.5 || leaf.useApprox > 0.5);
    reflectionShadows = u.flags1.z;
  var color = shadeSolarInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows, leaf.color);
  return color;
}`;

test('false projection exactly preserves signature, branch order, shadow flags and prior color', () => {
  const actual = range(output, 'specularSolarLight').text;
  assert.equal(actual, FALSE_BODY);
  assert.equal(range(output, 'specularMain').text, range(source, 'specularMain').text);
  assert.match(actual, /waterMode: bool/);
  assert.doesNotMatch(actual.slice(actual.indexOf('{')), /waterMode|waterAttenuation|WATER_SEC_/);
  assert.equal(actual.split('getSkyColor(').length, 2);
  assert.ok(actual.indexOf('leaf.hit.t < 0.0') < actual.indexOf('leaf.useShaded > 0.5'));
  assert.ok(actual.indexOf('leaf.useShaded > 0.5') < actual.indexOf('shadeSolarInternal('));
  const shade = range(output, 'shadeSolarInternal').text;
  assert.equal(shade, range(source, 'shadeSolarInternal').text);
  assert.match(shade, /if \(hit.emission > 0\.001\) \{ return prior; \}/);
  assert.match(actual, /mainShadows, reflectionShadows, leaf.color\)/);
});

test('only Solar source changes; every other retained function body and manifest stays identical', () => {
  assert.equal(changed.manifest, graph.manifest);
  assert.deepEqual(Object.keys(changed.files), Object.keys(graph.files));
  for (const [name, text] of Object.entries(graph.files)) if (name !== file) assert.equal(changed.files[name], text);
  const oldNames = new Set([...selector.maskStageComments(source).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]));
  const newNames = [...selector.maskStageComments(output).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  assert.equal(new Set(newNames).size, newNames.length);
  for (const name of newNames) {
    assert.ok(oldNames.has(name), 'no added helper: ' + name);
    if (name !== 'specularSolarLight') assert.equal(range(output, name).text, range(source, name).text, name);
  }
  // Source projection without dependency pruning permits a complete byte oracle.
  const unpruned = applySource(source, range, (text, entry) => {
    assert.equal(entry, 'specularMain'); return text;
  });
  assert.equal(unpruned.replace(range(unpruned, 'specularSolarLight').text,
    range(source, 'specularSolarLight').text), source);
  assert.equal(output, select(unpruned, 'specularMain'));
});

test('every emitted caller must be the one literal-false compact entry, including nested/additional calls', () => {
  const invocation = 'specularSolarLight(leaf, false)';
  assert.equal(source.split(invocation).length, 2);
  for (const replacement of ['specularSolarLight(leaf, waterMode)', 'specularSolarLight(leaf, true)',
    'specularSolarLight(leaf, u.flags1.z > 0.5)', 'specularSolarLight(leaf, bool(false))',
    'specularSolarLight(leaf, specularSolarLight(leaf, false).x > 0.0)']) {
    assert.throws(() => applySource(source.replace(invocation, replacement), range, select), /literal-false/);
  }
  const nested = source + '\nfn extraSolarCaller(leaf:SpecularContinuationLeaf)->vec3f { return specularSolarLight(leaf, false); }';
  assert.throws(() => applySource(nested, range, select), /literal-false/);
  assert.throws(() => applySource(source + '\n// specularSolarLight(leaf, false)', range, select), /literal-false/);
  // Even a sole literal-false call moved out of the compact entry is unsupported.
  const moved = source.replace(invocation, 'extraSolarCaller(leaf)')
    + '\nfn extraSolarCaller(leaf:SpecularContinuationLeaf)->vec3f { return specularSolarLight(leaf, false); }';
  assert.throws(() => applySource(moved, range, select), /literal-false/);
});

test('wet graph is identity, retaining water branches and parameterized callers', () => {
  const wet = manifest.buildSpecularTransportWGSL(ray, { ...params, primaryWater: true });
  const result = applyGraph(wet, range, select);
  assert.equal(result, wet); assert.equal(result.files, wet.files); assert.equal(result.manifest, wet.manifest);
  assert.match(range(result.files[file], 'specularSolarLight').text, /if \(waterMode\)/);
  assert.match(range(result.files[file], 'specularSolarLight').text, /waterAttenuation\(leaf.waterPath\)/);
  assert.match(range(result.files[file], 'specularMain').text, /specularSolarLight\(leaf, waterMode\)/);
  assert.throws(() => applySource(wet.files[file], range, select), /literal-false/);
});

test('source drift, reapplication, duplicate helpers, missing selectors and unknown graph capabilities reject', () => {
  const original = range(source, 'specularSolarLight').text;
  for (const text of [original.replace('{', '{\n// drift'), original.replace('leaf.hit.t < 0.0', 'leaf.hit.t <= 0.0'),
    original.replace('leaf.color)', 'leaf.hit.color)')]) {
    assert.throws(() => applySource(source.replace(original, text), range, select), /helper drift/);
  }
  assert.throws(() => applySource(output, range, select), /helper drift/);
  assert.throws(() => applySource(source + '\n' + original, range, select));
  assert.throws(() => applySource('fn unrelated() {}', range, select));
  for (const args of [[null, range, select], [source, null, select], [source, range, null]]) {
    assert.throws(() => applySource(...args), TypeError);
  }
  for (const name of ['specularSolarLight', 'specularMain']) {
    for (const corrupt of [r => ({ ...r, start: -1 }), r => ({ ...r, end: source.length + 1 }),
      r => ({ ...r, text: r.text + ' ' }), r => ({ ...r, start: r.start + 1 })]) {
      assert.throws(() => applySource(source, (text, target) => {
        const found = range(text, target); return target === name ? corrupt(found) : found;
      }, select), /range drift/);
    }
  }
  for (const invalid of [null, {}, { ...graph, files: {} },
    { ...graph, manifest: { ...graph.manifest, entryPoint: 'glassMain' } },
    { ...graph, manifest: { ...graph.manifest, primaryWater: undefined } },
    { ...graph, manifest: { ...graph.manifest, primaryWater: 'false' } },
    { ...graph, manifest: { ...graph.manifest, recordType: 'SpecularContinuationPixel' } }]) {
    assert.throws(() => applyGraph(invalid, range, select), /graph required|capability required/);
  }
});

test('optional actual Naga validates dry Lab/Earth line-light profiles and unchanged wet original',
  { skip: !process.env.AIR_WGSL_VALIDATOR }, () => {
    for (const extra of [{ worldGeometry: false, globalRelief: false }, { lineLighting: false },
      { lineLighting: true }, { primaryWater: true }]) {
      const input = manifest.buildSpecularTransportWGSL(ray, { ...params, ...extra });
      const result = applyGraph(input, range, select);
      if (extra.primaryWater === true) assert.equal(result, input);
      const validation = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
        input: result.files[file], encoding: 'utf8', windowsHide: true, timeout: 30000,
      });
      assert.ifError(validation.error); assert.equal(validation.status, 0, validation.stdout + validation.stderr);
    }
  });
