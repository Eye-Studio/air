import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildFusedViewSkyField } from '../shaders/webgpu/fused-view-sky-field.mjs';
import { buildViewSkyField } from '../shaders/webgpu/view-sky-field.mjs';

const { ray, manifest, window: w } = await loadRayTransport('direct');
const selector = w.EngineWgslModuleSelector;
const fn = (s, n) => selector.functionRange(s, n).text;
function input(options = {}) {
  const opts = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
    primaryWater: false, cloudTransport: false, ...options };
  return { ...selector,
    directPrepare: selector.selectStageModuleSource(
      manifest.buildDirectTransportWGSL(ray, opts).files['direct-prepare.wgsl'], 'directMain'),
    specularSolar: selector.selectStageModuleSource(
      manifest.buildSpecularTransportWGSL(ray, opts).files['specular-solar-lighting.wgsl'], 'specularMain'),
    aerialProducer: w.EngineAerialField.build(manifest.buildRayPassWGSL(ray, 'atmosphere', {
      ...opts, primarySkyDeferred: false, pruneStageFunctions: false,
    })).producer };
}
const ordinary = input();
const output = buildFusedViewSkyField(ordinary);
const entries = { producer: 'aerialFieldMain', directPrepare: 'directMain', specularSolar: 'specularMain' };

test('canonical clear/dry variants fuse into the existing sole rgba32float field', () => {
  const pruned = { ...ordinary,
    aerialProducer: selector.selectStageModuleSource(ordinary.aerialProducer, 'aerialFieldMain') };
  assert.doesNotMatch(pruned.aerialProducer, /\bfn\s+integrateClouds\s*\(/);
  for (const args of [ordinary, pruned, input({ proPrimarySkyMiss: true }), input({ globalRelief: false, lineLighting: false })]) {
    const result = buildFusedViewSkyField(args);
    assert.deepEqual(Object.keys(result), Object.keys(entries));
    for (const [kind, entry] of Object.entries(entries)) {
      assert.equal(selector.selectStageModuleSource(result[kind], entry), result[kind]);
      assert.equal((result[kind].match(/@group\(1\) @binding\(10\)/g) || []).length, 1);
      assert.match(result[kind], new RegExp(`var ${kind === 'producer' ? 'aerialField' : 'viewSkyField'}: texture_storage_2d<rgba32float, ${kind === 'producer' ? 'write' : 'read'}>`));
    }
    assert.doesNotMatch(result.producer, /viewSkyField|fn (?:directMain|specularMain|atmosphereMain)\(/);
    assert.equal((result.producer.match(/@compute/g) || []).length, 1);
  }
  assert.deepEqual(buildFusedViewSkyField(pruned), output);
});

test('positive surface entry text is preserved verbatim around the inserted SKY branch', () => {
  const before = fn(ordinary.aerialProducer, 'aerialFieldMain');
  const after = fn(output.producer, 'aerialFieldMain');
  const start = after.indexOf('  // Negative SKY tags');
  const end = after.indexOf('  // Only metric depth/normal');
  assert.ok(start > after.indexOf('if (any(vec2u(leaderPixel) >= dims))'));
  assert.equal(after.slice(0, start) + after.slice(end), before);
  assert.equal(fn(output.producer, 'integrateAtmosphereToResolvedSurface'),
    fn(ordinary.aerialProducer, 'integrateAtmosphereToResolvedSurface'));
  assert.ok(after.indexOf('-1.0)') < start);
  assert.ok(after.indexOf('base + vec2u(1u) >= view') < start);
  assert.ok(after.indexOf('waterContains(uCamPos())') < start);
});

test('SKY branch requires complete four misses and finite normalized-alpha integration', () => {
  const main = fn(output.producer, 'aerialFieldMain');
  const sky = main.slice(main.indexOf('  // Negative SKY tags'), main.indexOf('  // Only metric'));
  assert.equal((sky.match(/\.w < 0.0/g) || []).length, 4);
  assert.match(sky, /all\(vec2u\(skyEnd\) < dims\)/);
  assert.match(sky, /\(proScreenUv\(leaderPixel, dims\) \+ proScreenUv\(skyEnd, dims\)\) \* 0.5/);
  assert.match(sky, /proCameraRay\(uv, vec2f\(0.0\), 0.0\)/);
  assert.match(sky, /integrateAtmosphereSegment\(rd, -1.0, false\)/);
  assert.match(sky, /layer.a >= 0.0 && layer.a <= 1.0 && all\(abs\(layer\) <= vec4f\(3.402823e38\)\)/);
  assert.match(sky, /vec4f\(layer.rgb, -2.0 - layer.a\)/);
  assert.match(sky, /\n    return;\n  }/);
  assert.equal(fn(output.producer, 'integrateAtmosphereSegment'), fn(ordinary.directPrepare, 'integrateAtmosphereSegment'));
});

test('consumers accept only finite SKY tags and decode bilinear alpha, never positive surface layers', () => {
  for (const kind of ['directPrepare', 'specularSolar']) {
    const valid = fn(output[kind], 'viewSkyFieldValid');
    assert.match(valid, /v.a >= -3.0 && v.a <= -2.0 && all\(abs\(v\) <= vec4f\(3.402823e38\)\)/);
    const lookup = fn(output[kind], 'viewSkyFieldLookup');
    for (const sample of ['a', 'b', 'c', 'd']) assert.ok(lookup.includes(`viewSkyFieldValid(${sample})`));
    assert.match(lookup, /let encoded = mix\(mix\(a, b, weight.x\), mix\(c, d, weight.x\), weight.y\);/);
    assert.match(lookup, /return vec4f\(encoded.rgb, -encoded.a - 2.0\);/);
    assert.match(lookup, /!\(bodyBlockRay <= 0.0\)/);
  }
  const valid = v => v[3] >= -3 && v[3] <= -2 && v.every(x => Math.abs(x) <= 3.402823e38);
  for (const alpha of [-1, 0, 0.5, 1, -3.01, -1.99, Infinity, NaN]) assert.equal(valid([1, 2, 3, alpha]), false);
  for (const rgb of [NaN, Infinity, -Infinity]) assert.equal(valid([rgb, 0, 0, -2.5]), false);
  for (const alpha of [0, 0.3, 1]) {
    const encoded = -2 - alpha;
    assert.equal(valid([70000, 0, 0, encoded]), true);
    assert.ok(Math.abs(-encoded - 2 - alpha) < 1e-15);
  }
  for (const weight of [0, 0.25, 0.7, 1]) {
    const encoded = -2 * (1 - weight) - 3 * weight;
    assert.ok(Math.abs(-encoded - 2 - weight) < 1e-15);
  }
});

test('all lookup fallback branches return invalid sentinels and one wrapper integral handles misses', () => {
  const standalone = buildViewSkyField(ordinary);
  for (const kind of ['directPrepare', 'specularSolar']) {
    const before = fn(standalone[kind], 'viewSkyFieldAtmosphere');
    const lookup = fn(output[kind], 'viewSkyFieldLookup');
    const wrapper = fn(output[kind], 'viewSkyFieldAtmosphere');
    const fallback = 'return integrateAtmosphereSegment(rd, bodyBlockRay, false);';
    assert.equal(before.split(fallback).length - 1, 5);
    const expected = before.replace('fn viewSkyFieldAtmosphere(', 'fn viewSkyFieldLookup(')
      .split(fallback).join('return vec4f(0.0, 0.0, 0.0, -1.0);')
      .replace('return mix(mix(a, b, weight.x), mix(c, d, weight.x), weight.y);',
        'let encoded = mix(mix(a, b, weight.x), mix(c, d, weight.x), weight.y);\n  return vec4f(encoded.rgb, -encoded.a - 2.0);');
    assert.equal(lookup, expected);
    assert.equal((lookup.match(/return vec4f\(0.0, 0.0, 0.0, -1.0\);/g) || []).length, 5);
    assert.doesNotMatch(lookup, /\bintegrateAtmosphereSegment\s*\(/);
    assert.equal((wrapper.match(/\bintegrateAtmosphereSegment\s*\(/g) || []).length, 1);
    assert.match(wrapper, /let cached = viewSkyFieldLookup\(rd, bodyBlockRay\);/);
    assert.match(wrapper, /if \(cached.a >= 0.0\) { return cached; }/);
    assert.ok(wrapper.includes(fallback));
  }
});

test('sun, stars, clouds, rings, geometry and consumer entrypoints remain canonical', () => {
  for (const kind of ['directPrepare', 'specularSolar']) {
    for (const match of ordinary[kind].matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      const name = match[1];
      let expected = fn(ordinary[kind], name);
      if (['getSkyColorInternal', 'getPrimarySkyColorFromProMiss'].includes(name)) {
        expected = expected.replace('integrateAtmosphereSegment(rd, bodyBlockRay, false)',
          'viewSkyFieldAtmosphere(rd, bodyBlockRay)');
      }
      assert.equal(fn(output[kind], name), expected, `${kind}/${name}`);
    }
  }
});

test('unsupported sources, anchor drift, mismatched policies and collisions fail closed', () => {
  assert.throws(() => buildFusedViewSkyField());
  for (const aerialProducer of [undefined, '', ordinary.aerialProducer.replace('dot(hit.xyz, leader.xyz) >= 0.9999', 'dot(hit.xyz, leader.xyz) >= 0.9998'),
    ordinary.aerialProducer.replace('integrateAtmosphereSegment(rd: vec3f,', 'integrateAtmosphereSegment(rd: vec3f /* drift */,') ,
    ordinary.aerialProducer + '\nfn viewSkyFieldCollision() {}',
    ordinary.aerialProducer + '\n@binding(10) @group(1) var extra: texture_storage_2d<rgba32float, read>;',
    ordinary.aerialProducer.replace('@workgroup_size(8, 8)\nfn aerialFieldMain', '@workgroup_size(16, 8)\nfn aerialFieldMain'),
    ordinary.aerialProducer.replace('var aerialField: texture_storage_2d<rgba32float, write>', 'var aerialField: texture_storage_2d<rgba16float, write>'),
  ]) assert.throws(() => buildFusedViewSkyField({ ...ordinary, aerialProducer }));
  for (const options of [{ cloudTransport: true }, { primaryWater: true }]) {
    assert.throws(() => buildFusedViewSkyField({ ...input(options), aerialProducer: ordinary.aerialProducer }));
  }
  for (const kind of ['directPrepare', 'specularSolar']) {
    assert.throws(() => buildFusedViewSkyField({ ...ordinary,
      [kind]: ordinary[kind] + '\nfn viewSkyFieldCollision() {}' }));
  }
});

let validator = process.env.AIR_WGSL_VALIDATOR;
for (let dir = dirname(fileURLToPath(import.meta.url)); !validator;) {
  const candidate = join(dir, 'native/target/debug/wgsl-validate.exe');
  if (existsSync(candidate)) validator = candidate;
  const parent = dirname(dir);
  if (parent === dir) break;
  dir = parent;
}
test('existing actual Naga validator accepts fused canonical stages', {
  skip: !validator && 'No existing native WGSL validator',
}, () => {
  for (const options of [{}, { proPrimarySkyMiss: true }, { globalRelief: false, lineLighting: false }]) {
    const args = input(options);
    for (const aerialProducer of [args.aerialProducer,
      selector.selectStageModuleSource(args.aerialProducer, 'aerialFieldMain')]) {
      for (const [kind, source] of Object.entries(buildFusedViewSkyField({ ...args, aerialProducer }))) {
        const result = spawnSync(validator, [], { input: source, encoding: 'utf8', timeout: 30000 });
        assert.equal(result.status, 0, `${kind}: ${result.error || ''}\n${result.stdout}\n${result.stderr}`);
      }
    }
  }
});
