import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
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
      manifest.buildSpecularTransportWGSL(ray, opts).files['specular-solar-lighting.wgsl'], 'specularMain') };
}
const ordinary = input();
const primaryMiss = input({ proPrimarySkyMiss: true });
const entries = { producer: 'viewSkyFieldMain', directPrepare: 'directMain', specularSolar: 'specularMain' };
const output = buildViewSkyField(ordinary);

test('real pruned clear/dry graphs, including primary MISS, produce closed opt-in stages', () => {
  for (const source of [ordinary, primaryMiss, input({ globalRelief: false, lineLighting: false })]) {
    const before = { directPrepare: source.directPrepare, specularSolar: source.specularSolar };
    const result = buildViewSkyField(source);
    assert.deepEqual(Object.keys(result), Object.keys(entries));
    for (const [kind, entry] of Object.entries(entries)) {
      assert.equal(selector.selectStageModuleSource(result[kind], entry), result[kind]);
      assert.match(result[kind], new RegExp(`@group\\(1\\) @binding\\(10\\) var viewSkyField: texture_storage_2d<rgba16float, ${kind === 'producer' ? 'write' : 'read'}>`));
    }
    assert.equal(source.directPrepare, before.directPrepare);
    assert.equal(source.specularSolar, before.specularSolar);
    assert.doesNotMatch(result.producer, /fn (?:getSkyColorInternal|getStarField|integrateClouds|orbitalRingSkyGlow|directMain)\b/);
    assert.match(result.producer, /@compute @workgroup_size\(8, 8\)/);
  }
});

test('producer invalidates first, requires complete primary-MISS quads and integrates only the centre ray', () => {
  const main = fn(output.producer, 'viewSkyFieldMain');
  assert.ok(main.indexOf('vec4f(0.0, 0.0, 0.0, -1.0)') < main.indexOf('let view ='));
  assert.match(main, /fieldDims != \(view \+ vec2u\(1\)\) \/ 2u/);
  assert.match(main, /local \+ vec2u\(1\) >= view/);
  assert.match(main, /!\(u.atmosphereParams.z > 0.5\)/);
  assert.equal((main.match(/textureLoad\(gbufHit0,/g) || []).length, 4);
  assert.equal((main.match(/\.w < 0.0/g) || []).length, 4);
  assert.match(main, /\(proScreenUv\(pixel, dims\) \+ proScreenUv\(pixel \+ vec2i\(1, 1\), dims\)\) \* 0.5/);
  assert.match(main, /proCameraRay\(uv, vec2f\(0.0\), 0.0\)/);
  assert.equal((main.match(/integrateAtmosphereSegment\(/g) || []).length, 1);
  assert.match(main, /integrateAtmosphereSegment\(rd, -1.0, false\)/);
  // Odd, tiny and stereo views: no incomplete quad is eligible.
  for (const width of [1, 2, 3, 17]) for (const height of [1, 2, 3, 19]) for (const eye of [0, 1, 23]) {
    let eligible = 0;
    for (let y = 0; y < Math.ceil(height / 2); y++) for (let x = 0; x < Math.ceil(width / 2); x++) {
      if (x * 2 + 1 >= width || y * 2 + 1 >= height) continue;
      assert.ok(x * 2 + eye + 1 < width + eye);
      eligible++;
    }
    assert.equal(eligible, Math.floor(width / 2) * Math.floor(height / 2));
  }
});

test('consumers change only the exact sky integral sites, retaining all other canonical policies', () => {
  for (const original of [ordinary, primaryMiss]) {
    const result = buildViewSkyField(original);
    for (const kind of ['directPrepare', 'specularSolar']) {
      for (const name of ['getSkyColorInternal', 'getPrimarySkyColorFromProMiss']) {
        if (!original[kind].includes(`fn ${name}(`)) continue;
        assert.equal(fn(result[kind], name), fn(original[kind], name).replace(
          'integrateAtmosphereSegment(rd, bodyBlockRay, false)', 'viewSkyFieldAtmosphere(rd, bodyBlockRay)'));
      }
      for (const name of ['integrateAtmosphereSegment', entries[kind]]) {
        assert.equal(fn(result[kind], name), fn(original[kind], name));
      }
    }
  }
});

test('bilinear four-load lookup has conservative validity, positive-clip and boundary fallback', () => {
  const lookup = fn(output.specularSolar, 'viewSkyFieldAtmosphere');
  assert.match(lookup, /!\(bodyBlockRay <= 0.0\)/);
  assert.equal((lookup.match(/textureLoad\(viewSkyField,/g) || []).length, 4);
  for (const sample of ['a', 'b', 'c', 'd']) assert.ok(lookup.includes(`viewSkyFieldValid(${sample})`));
  assert.match(lookup, /!all\(coarse >= vec2f\(0.0\)\)/);
  assert.match(lookup, /!all\(coarse < vec2f\(dims\) - vec2f\(1.0\)\)/);
  assert.ok(lookup.indexOf('!all(coarse >=') < lookup.indexOf('vec2i(floor(coarse))'));
  assert.match(lookup, /return mix\(mix\(a, b, weight.x\), mix\(c, d, weight.x\), weight.y\)/);
  for (const call of lookup.matchAll(/return integrateAtmosphereSegment\(([^;]+)\);/g)) {
    assert.equal(call[1], 'rd, bodyBlockRay, false');
  }
  const valid = fn(output.specularSolar, 'viewSkyFieldValid');
  assert.match(valid, /v.a >= 0.0 && all\(abs\(v\) <= vec4f\(65504.0\)\)/);
  const check = v => v[3] >= 0 && v.every(x => Math.abs(x) <= 65504);
  for (const v of [[0, 0, 0, -1], [NaN, 0, 0, 0], [Infinity, 0, 0, 0], [0, 0, 0, Infinity]]) assert.equal(check(v), false);
  assert.equal(check([65504, 0, 3, 0]), true);
});

test('analytic same-compute-Y projection inverts quad centres with jitter, eye offsets, FOV and ray norms', () => {
  const lookup = fn(output.specularSolar, 'viewSkyFieldAtmosphere');
  assert.match(lookup, /normalize\(rd \/ scale\)/);
  assert.match(lookup, /let z = dot\(direction, cross\(right, up\)\) \/ determinant/);
  assert.match(lookup, /z > 0.0/);
  assert.match(lookup, /uv.x \* view.y - coverage.x \+ 0.5 \* view.x/);
  assert.match(lookup, /-uv.y \* view.y \+ coverage.y \* u.prevCamRight.w \+ 0.5 \* view.y/);
  assert.equal((lookup.match(/u.prevCamRight.w/g) || []).length, 1);
  for (const [width, height] of [[788, 559], [17, 9]]) for (const eye of [0, 23, 789]) {
    for (const sign of [-1, 1]) for (const coverage of [[0, 0], [-0.25, 0.25], [0.25, -0.25]]) {
      for (const fov of [20, 90, 145]) for (const norm of [0.01, 1, 70]) {
        const pixel = [eye + 4, 2], end = [pixel[0] + 1, pixel[1] + 1];
        const screen = p => [(p[0] + 0.5 - eye - width / 2 + coverage[0]) / height,
          -(p[1] + 0.5 - height / 2) / height + coverage[1] * sign / height];
        const a = screen(pixel), b = screen(end), uv = a.map((v, i) => (v + b[i]) / 2);
        const f = Math.tan(fov * Math.PI / 360), rd = [uv[0] * f * norm, uv[1] * f * norm, norm];
        const projected = [rd[0] / (rd[2] * f), rd[1] / (rd[2] * f)];
        const frag = [projected[0] * height - coverage[0] + width / 2,
          -projected[1] * height + coverage[1] * sign + height / 2];
        assert.ok(Math.abs((frag[0] - 1) / 2 - 2) < 1e-10);
        assert.ok(Math.abs((frag[1] - 1) / 2 - 1) < 1e-10);
      }
    }
  }
});

test('Specular restores pruned camera dependencies without duplicate definitions', () => {
  assert.doesNotMatch(ordinary.specularSolar, /fn coverageSampleFramebufferOffset\(/);
  for (const name of ['coverageSampleFramebufferOffset', 'uCamForward', 'uCamRight', 'uCamUp', 'uFov', 'uResolution']) {
    assert.equal(fn(output.specularSolar, name), fn(ordinary.directPrepare, name));
    assert.equal((output.specularSolar.match(new RegExp(`fn ${name}\\(`, 'g')) || []).length, 1);
  }
});

test('missing, duplicate, drifting, wet/cloud and unpruned inputs fail closed', () => {
  assert.throws(() => buildViewSkyField(), /requires/);
  const mutate = (kind, from, to) => ({ ...ordinary, [kind]: ordinary[kind].replace(from, to) });
  for (const args of [
    mutate('directPrepare', 'baseUv.y = -baseUv.y;', 'baseUv.y = baseUv.y;'),
    mutate('directPrepare', 'fovScale = tan(', 'fovScale = sin('),
    mutate('directPrepare', 'integrateAtmosphereSegment(rd, bodyBlockRay, false)', 'integrateAtmosphereSegment(rd, -1.0, false)'),
    mutate('specularSolar', 'integrateAtmosphereSegment(rd, bodyBlockRay, false)', 'integrateAtmosphereSegment(rd, bodyBlockRay, true)'),
    mutate('specularSolar', 'return u.camPosFov.w;', 'return 45.0;'),
    { ...ordinary, directPrepare: ordinary.directPrepare + '\nfn unused() {}' },
    { ...ordinary, directPrepare: ordinary.directPrepare + '\n' + fn(ordinary.directPrepare, 'proScreenUv') },
    input({ cloudTransport: true }), input({ primaryWater: true }),
  ]) assert.throws(() => buildViewSkyField(args));
});

test('binding10 and reserved names reject collisions rather than silently pruning them', () => {
  for (const kind of ['directPrepare', 'specularSolar']) for (const collision of [
    '@group(1) @binding(10) var occupied: texture_storage_2d<rgba16float, read>;',
    '@binding(10) @group(1) var occupied: texture_storage_2d<rgba16float, read>;',
    'fn viewSkyFieldOther() {}',
  ]) assert.throws(() => buildViewSkyField({ ...ordinary, [kind]: ordinary[kind] + '\n' + collision }), /collision/);
});

let validator = process.env.AIR_WGSL_VALIDATOR;
for (let dir = dirname(fileURLToPath(import.meta.url)); !validator;) {
  const candidate = join(dir, 'native/target/debug/wgsl-validate.exe');
  if (existsSync(candidate)) validator = candidate;
  const parent = dirname(dir);
  if (parent === dir) break;
  dir = parent;
}
test('actual existing native Naga validates all three stages across canonical clear/dry variants', {
  skip: !validator && 'No existing native WGSL validator',
}, () => {
  for (const options of [{}, { proPrimarySkyMiss: true }, { globalRelief: false, lineLighting: false }]) {
    for (const [kind, source] of Object.entries(buildViewSkyField(input(options)))) {
      const result = spawnSync(validator, [], { input: source, encoding: 'utf8', timeout: 30000 });
      assert.equal(result.status, 0, `${kind}: ${result.error || ''}\n${result.stdout}\n${result.stderr}`);
    }
  }
});
