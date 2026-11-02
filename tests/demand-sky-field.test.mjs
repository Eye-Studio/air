import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildDemandSkyField, DEMAND_SKY_SIZE, demandSkyOctEncode, demandSkyOctDecode,
  demandSkyTaps, demandSkyMappingWGSL } from '../shaders/webgpu/demand-sky-field.mjs';

const { ray, manifest, window: w } = await loadRayTransport('direct');
const selector = w.EngineWgslModuleSelector;
const fn = (s, n) => selector.functionRange(s, n).text;
function input(options = {}) {
  const opts = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
    primaryWater: false, cloudTransport: false, ...options };
  const specular = manifest.buildSpecularTransportWGSL(ray, opts);
  return { ...selector, specularManifest: specular.manifest,
    directPrepare: selector.selectStageModuleSource(
      manifest.buildDirectTransportWGSL(ray, opts).files['direct-prepare.wgsl'], 'directMain'),
    specularSolar: selector.selectStageModuleSource(specular.files['specular-solar-lighting.wgsl'], 'specularMain') };
}
const ordinary = input(), output = buildDemandSkyField(ordinary);
const entries = { producer: 'demandSkyProduceMain', primaryMark: 'demandSkyPrimaryMain',
  specularMark: 'demandSkySpecularMain', directPrepare: 'directMain', specularSolar: 'specularMain', clear: 'demandSkyClearMain' };

test('six closed modules use the exact sparse-cache resource contracts without scene bindings in SpecularMark', () => {
  assert.equal(DEMAND_SKY_SIZE, 512);
  assert.match(demandSkyMappingWGSL, /const demandSkySize: u32 = 512u;/);
  assert.deepEqual(Object.keys(output), Object.keys(entries));
  for (const [kind, entry] of Object.entries(entries)) {
    if (['directPrepare', 'specularSolar'].includes(kind)) {
      assert.equal(selector.selectStageModuleSource(output[kind], entry), output[kind]);
    }
    assert.doesNotMatch(output[kind], /\bfn\s+atomic(?:Load|Store|Or)\b/);
    fn(output[kind], entry);
    assert.equal((output[kind].match(/@compute/g) || []).length, 1);
  }
  for (const kind of ['directPrepare', 'specularSolar']) {
    assert.match(output[kind], /@group\(1\) @binding\(10\) var demandSkyField: texture_storage_2d<rgba32float, read>/);
    assert.doesNotMatch(fn(output[kind], 'demandSkyLookup'), /proScreenUv|uResolution|uCamForward|uFov/);
  }
  assert.match(output.producer, /@group\(1\) @binding\(0\) var<storage, read_write> demandSkyFlags/);
  assert.match(output.producer, /@group\(1\) @binding\(1\) var demandSkyField: texture_storage_2d<rgba32float, write>/);
  for (const kind of ['producer', 'primaryMark']) {
    assert.equal((output[kind].match(/@group\(1\)/g) || []).length, 2);
    assert.doesNotMatch(output[kind], /@group\(2\)/);
  }
  assert.match(output.primaryMark, /@group\(1\) @binding\(0\) var demandSkyPrimaryHit: texture_storage_2d<rgba32float, read>/);
  assert.match(output.primaryMark, /@group\(1\) @binding\(1\) var<storage, read_write> demandSkyFlags/);
  assert.doesNotMatch(output.specularMark, /@group\([12]\)|\bu\.|var<uniform> u:|integrateAtmosphere|proCameraRay/);
  assert.equal((output.specularMark.match(/@binding\(/g) || []).length, 3);
  assert.equal((output.clear.match(/@binding\(/g) || []).length, 2);
});

test('canonical geometry, sun, stars, clouds, ring, camera and atmosphere functions remain verbatim', () => {
  for (const args of [ordinary, input({ proPrimarySkyMiss: true }), input({ globalRelief: false, lineLighting: false })]) {
    const result = buildDemandSkyField(args);
    for (const kind of ['directPrepare', 'specularSolar']) {
      for (const [, name] of args[kind].matchAll(/\bfn\s+(\w+)\s*\(/g)) {
        let expected = fn(args[kind], name);
        if (['getSkyColorInternal', 'getPrimarySkyColorFromProMiss'].includes(name)) {
          expected = expected.replace('integrateAtmosphereSegment(rd, bodyBlockRay, false)', 'demandSkyAtmosphere(rd, bodyBlockRay)');
        }
        assert.equal(fn(result[kind], name), expected, `${kind}/${name}`);
      }
    }
    assert.equal(fn(result.producer, 'integrateAtmosphereSegment'), fn(args.directPrepare, 'integrateAtmosphereSegment'));
    for (const name of ['proPixelCoord', 'proScreenUv', 'proCameraRay']) {
      assert.equal(fn(result.primaryMark, name), fn(args.directPrepare, name));
    }
  }
});

test('world octahedral mapping round-trips both folds, axes, poles and nonunit finite directions', () => {
  for (const rd of [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0],
    [1, 1, -1], [-2, 3, -4], [-1, -1, -1], [1e-30, -2e-30, 3e-30], [1e30, 2e30, -3e30],
    ...Array.from({ length: 500 }, (_, i) => [Math.sin(i * 3.1), Math.cos(i * 1.7), Math.sin(i * 0.7)])]) {
    const uv = demandSkyOctEncode(rd), decoded = demandSkyOctDecode(uv), norm = Math.hypot(...rd);
    assert.ok(uv.every(x => x >= 0 && x <= 1));
    decoded.forEach((x, i) => assert.ok(Math.abs(x - rd[i] / norm) < 1e-12));
  }
  assert.deepEqual(demandSkyOctEncode([0, 0, 1]), [0.5, 0.5]);
  assert.deepEqual(demandSkyOctEncode([0, 0, -1]), [1, 1]);
});

test('border and invalid directions fall back, while eligible coordinates mark exactly four bilinear taps', () => {
  for (const rd of [[0, 0, 0], [NaN, 1, 0], [0, Infinity, 1], [0, 0, -Infinity], [Number.MAX_VALUE, 0, 0],
    [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]) assert.equal(demandSkyTaps(rd), null);
  assert.deepEqual(demandSkyTaps([0, 0, 1]), {
    indices: [255 * 512 + 255, 255 * 512 + 256, 256 * 512 + 255, 256 * 512 + 256], weight: [0.5, 0.5] });
  const mark = fn(output.specularMark, 'demandSkyMark');
  assert.equal((mark.match(/atomicOr\(/g) || []).length, 4);
  assert.match(mark, /atomicOr\(&demandSkyFlags\[index \+ demandSkySize \+ 1u\], 1u\)/);
  assert.match(fn(output.specularMark, 'demandSkyCoord'), /lo \+ vec2f\(1.0\) < vec2f\(f32\(demandSkySize\)\)/);
});

test('lookup validates all taps, body clip and missing data with only one canonical fallback call site', () => {
  for (const kind of ['directPrepare', 'specularSolar']) {
    const lookup = fn(output[kind], 'demandSkyLookup'), wrapper = fn(output[kind], 'demandSkyAtmosphere');
    assert.doesNotMatch(lookup, /integrateAtmosphereSegment/);
    assert.equal((lookup.match(/return vec4f\(0.0, 0.0, 0.0, -1.0\)/g) || []).length, 3);
    assert.match(lookup, /!\(bodyBlockRay <= 0.0\)/);
    assert.match(lookup, /textureDimensions\(demandSkyField\) != vec2u\(demandSkySize\)/);
    for (const sample of ['a', 'b', 'c', 'd']) assert.ok(lookup.includes(`demandSkyValid(${sample})`));
    assert.equal((wrapper.match(/integrateAtmosphereSegment\(/g) || []).length, 1);
    assert.match(wrapper, /if \(cached.a >= 0.0\) { return cached; }/);
    assert.match(wrapper, /return integrateAtmosphereSegment\(rd, bodyBlockRay, false\)/);
    assert.match(fn(output[kind], 'demandSkyValid'), /v.a >= 0.0 && v.a <= 1.0 && all\(abs\(v\) <= vec4f\(3.402823e38\)\)/);
  }
});

test('same-frame flags gate sparse production and clear resets every cell, while both marker paths check eligibility', () => {
  const producer = fn(output.producer, 'demandSkyProduceMain');
  assert.match(producer, /\(state & 1u\) == 0u \|\| \(state & 2u\) != 0u/);
  assert.ok(producer.indexOf('(state & 2u)') < producer.indexOf('integrateAtmosphereSegment('));
  assert.equal((producer.match(/integrateAtmosphereSegment\(/g) || []).length, 1);
  assert.match(producer, /integrateAtmosphereSegment\(rd, -1.0, false\)/);
  assert.ok(producer.indexOf('textureStore(') < producer.indexOf('atomicOr('));
  const clear = fn(output.clear, 'demandSkyClearMain');
  assert.match(clear, /atomicStore\(&demandSkyFlags\[gid.y \* demandSkySize \+ gid.x\], 0u\)/);
  assert.match(clear, /vec4f\(0.0, 0.0, 0.0, -1.0\)/);
  const primary = fn(output.primaryMark, 'demandSkyPrimaryMain');
  const viewGuard = 'if (any(gid.xy >= vec2u(uResolution()))) { return; }';
  assert.ok(primary.includes(viewGuard));
  assert.ok(primary.indexOf(viewGuard) < primary.indexOf('proPixelCoord(gid)'));
  // Rounded workgroups must not mark a neighboring eye in a wider shared target.
  for (const width of [1, 9, 17, 35]) for (const eye of [0, width]) {
    const marked = [];
    for (let gid = 0; gid < Math.ceil(width / 8) * 8; gid++) {
      if (gid >= width) continue;
      const pixel = gid + eye;
      if (pixel < width * 2) marked.push(pixel);
    }
    assert.equal(marked.length, width);
    assert.ok(marked.every(pixel => pixel >= eye && pixel < eye + width));
  }
  assert.match(primary, /textureLoad\(demandSkyPrimaryHit, pixel\).w < 0.0/);
  assert.match(primary, /demandSkyMark\(proCameraRay\(proScreenUv\(pixel, dims\), vec2f\(0.0\), 0.0\)\)/);
  const layouts = ordinary.specularManifest.layouts;
  const offset = (s, m) => layouts[s].members.find(x => x.name === m).offset;
  assert.equal(layouts.SpecularCompactPixel.stride / 4, 96);
  assert.equal(offset('SpecularCompactPixel', 'base') + offset('SpecularStageBase', 'applyReflection'), 16);
  assert.equal(offset('SpecularCompactPixel', 'leaf') + offset('SpecularContinuationLeaf', 'rd'), 224);
  assert.equal(offset('SpecularCompactPixel', 'leaf') + offset('SpecularContinuationLeaf', 'hit') + offset('Hit', 't'), 240);
  const spec = fn(output.specularMark, 'demandSkySpecularMain');
  for (const word of [4, 56, 57, 58, 60]) assert.ok(spec.includes(`base + ${word}u`));
  assert.match(spec, /index >= demandSkyScan.count \|\| index >= arrayLength\(&demandSkyRecords\) \/ 96u/);
  // Later tiles request only new work: already-produced cells retain bit 2.
  const state = new Uint32Array(512 * 512);
  const request = rd => { for (const i of demandSkyTaps(rd)?.indices ?? []) state[i] |= 1; };
  const produce = () => { let count = 0; state.forEach((s, i) => { if ((s & 1) && !(s & 2)) { state[i] |= 2; count++; } }); return count; };
  request([0, 0, 1]); assert.equal(produce(), 4); request([0, 0, 1]); assert.equal(produce(), 0);
  request([1, 2, -3]); assert.equal(produce(), 4); state.fill(0); assert.equal(produce(), 0);
});

test('wet, cloudy, drifting ABI, binding/name collisions and unpruned sources fail closed', () => {
  assert.throws(() => buildDemandSkyField());
  for (const opts of [{ cloudTransport: true }, { primaryWater: true }]) assert.throws(() => buildDemandSkyField(input(opts)));
  for (const patch of [
    { specularSolar: ordinary.specularSolar.replace(/(struct SpecularCompactPixel\s*\{\s*isSpecular:) f32,/, '$1 vec2f,') },
    { specularSolar: ordinary.specularSolar.replace(/(struct SpecularContinuationLeaf\s*\{[\s\S]*?\brd:) vec3f,/, '$1 vec4f,') },
    { directPrepare: ordinary.directPrepare.replace('baseUv.y = -baseUv.y;', 'baseUv.y = baseUv.y;') },
    { directPrepare: ordinary.directPrepare + '\nfn unused() {}' },
    { directPrepare: ordinary.directPrepare + '\nfn demandSkyCollision() {}' },
    { specularSolar: ordinary.specularSolar + '\n@group(1) @binding(10) var extra: texture_storage_2d<rgba32float, read>;' },
  ]) {
    const [kind, source] = Object.entries(patch)[0];
    assert.notEqual(source, ordinary[kind], `mutation did not match ${kind}`);
    assert.throws(() => buildDemandSkyField({ ...ordinary, ...patch }), undefined,
      `mutation ${kind}: ${source.slice(0, 100)}`);
  }
});

let validator = process.env.AIR_WGSL_VALIDATOR;
for (let dir = dirname(fileURLToPath(import.meta.url)); !validator;) {
  const candidate = join(dir, 'native/target/debug/wgsl-validate.exe');
  if (existsSync(candidate)) validator = candidate;
  const parent = dirname(dir); if (parent === dir) break; dir = parent;
}
test('existing actual Naga validates all six sources across canonical clear/dry variants', {
  skip: !validator && 'No existing native WGSL validator',
}, () => {
  for (const opts of [{}, { proPrimarySkyMiss: true }, { globalRelief: false, lineLighting: false }]) {
    for (const [kind, source] of Object.entries(buildDemandSkyField(input(opts)))) {
      const result = spawnSync(validator, [], { input: source, encoding: 'utf8', timeout: 30000 });
      assert.equal(result.status, 0, `${kind}: ${result.error || ''}\n${result.stdout}\n${result.stderr}`);
    }
  }
});
