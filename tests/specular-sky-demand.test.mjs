import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { createSpecularSkyDemandWGSL } from '../shaders/webgpu/specular-sky-demand.mjs';

const context = { window: {} };
vm.createContext(context);
for (const name of ['wgsl-module-selector.js', 'ray-header.js', 'ray-intersections.js', 'ray-pro-gbuffer.js', 'ray-pro-effects-reflect.js']) {
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/' + name, import.meta.url), 'utf8'), context);
}
const ray = context.window.EngineShaderChunks.webgpuRay;
const selector = context.window.EngineWgslModuleSelector;
const fr = selector.functionRange;
// The selector validates even unreachable helpers before pruning. Complete the
// canonical header's dofNoiseSeed -> hash edge with its real shared definition.
const hash = fr(ray.createRayIntersectionsWGSL(), 'hash').text;
const headerEntry = `@compute @workgroup_size(1) fn skyDemandHeaderMain() {
  let resolution = uResolution(); let offset = uEyeOffsetX(); let cam = uCamPos();
  let center = uBodyCenter(); let height = uCameraHeight(); let radius = uGravityBodyRadius();
}`;
const prunedHeader = selector.selectStageModuleSource(ray.createRayHeaderWGSL(32, true) + '\n' + hash + '\n' + headerEntry,
  'skyDemandHeaderMain');
const header = prunedHeader.replace(/@compute\s+@workgroup_size\(1\)\s+fn skyDemandHeaderMain\(\)\s*\{[^}]*\}/, '');
const modules = createSpecularSkyDemandWGSL(header);
const entries = { classify: 'specularSkyDemandClassifyMain', finalize: 'specularSkyDemandFinalizeMain' };
const selected = Object.fromEntries(Object.entries(modules).map(([name, source]) =>
  [name, selector.selectStageModuleSource(source, entries[name])]));
test('atomic builtins survive shared module selection without accepting unknown calls', () => {
  assert.match(selected.classify, /atomicAdd\(/);
  assert.match(selected.finalize, /atomicLoad\(/);
  assert.throws(() => selector.selectStageModuleSource(modules.finalize.replace('atomicLoad(', 'atomicFiction('), entries.finalize), /atomicFiction/);
});
const body = (source, name) => {
  const text = fr(source, name).text;
  return text.slice(text.indexOf('{') + 1, -1);
};
const smoothstep = (lo, hi, x) => {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};
const uniforms = (overrides = {}) => ({ flags0: { w: 1 }, flags1: { y: 0 }, params0: { x: 100 }, ...overrides });
// Execute the generated scalar predicate as JS, not WGSL/GPU/f32 emulation.
const predicate = new Function('depth', 'reflectivity', 'roughness', 'u', 'max', 'smoothstep',
  body(modules.classify, 'skyDemandEligible'));
const eligible = (depth, reflectivity, roughness, u = uniforms()) =>
  predicate(depth, reflectivity, roughness, u, Math.max, smoothstep);
const canonicalPrefix = body(ray.createRayProEffectsReflectWGSL(), 'applySpecularReflection').split('  let reflDir =')[0];
const canonicalPredicate = new Function('hit', 'u', 'max', 'smoothstep',
  canonicalPrefix.replaceAll('return baseColor;', 'return false;') + 'return true;');
const select = (a, b, condition) => condition ? b : a;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const materialPredicate = new Function('h0', 'h1', 'h2', 'skyDemandFinite', 'floor', 'u32', 'select', 'clamp', 'skyDemandEligible',
  body(modules.classify, 'skyDemandMaterialEligible').replace(/\b(\d+)u\b/g, '$1'));
const material = (depth, reflection, roughness, flags, sphereId = -1, u = uniforms()) => materialPredicate(
  { w: depth }, { w: reflection }, { x: roughness, z: flags, w: sphereId },
  Number.isFinite, Math.floor, x => x >>> 0, select, clamp, (d, r, s) => eligible(d, r, s, u));

test('factory rejects missing headers and returns separate entry modules without host dependencies', () => {
  for (const value of [null, undefined, '', ' ', 1, {}]) assert.throws(() => createSpecularSkyDemandWGSL(value), /header/);
  assert.deepEqual(Object.keys(modules), ['classify', 'finalize']);
  assert.ok(Object.isFrozen(modules));
  for (const [key, source] of Object.entries(modules)) {
    assert.ok(source.startsWith(header));
    assert.match(selected[key], new RegExp('fn ' + entries[key]));
    assert.doesNotMatch(selected[key], /fn vsMain|fn dofNoiseSeed|fn hash\b/);
    assert.doesNotMatch(source, /integrateAtmosphere|textureSample|traceScene|window\./);
  }
});

test('canonical eligibility guards stay source-identical and scalar boundary behavior agrees', () => {
  const guards = canonicalPrefix.replaceAll('return baseColor;', 'return false;');
  const normalize = source => source.replace(/\s+/g, '');
  assert.equal(normalize(body(modules.classify, 'skyDemandEligible')),
    normalize(('\n  if (depth < 0.0) { return false; }' + guards + '  return true;')
      .replaceAll('hit.reflectivity', 'reflectivity').replaceAll('hit.roughness', 'roughness').replaceAll('hit.t', 'depth')));
  for (const depth of [-1, -0, 0, 0.001, 65, 99, 99.99, 100, 101]) {
    for (const reflection of [0, 0.00999, 0.01, 0.04, 1]) {
      for (const roughness of [0, 0.02, 0.02001, 0.49999, 0.5, 1]) {
        for (const enabled of [0, 0.49999, 0.5, 1]) for (const glossy of [0, 0.5, 1]) {
          const u = uniforms({ flags0: { w: enabled }, flags1: { y: glossy } });
          assert.equal(eligible(depth, reflection, roughness, u), depth >= 0 && canonicalPredicate(
            { t: depth, reflectivity: reflection, roughness }, u, Math.max, smoothstep));
        }
      }
    }
  }
});

test('canonical opaque flags, character roughness and rigid material override determine potential demand', () => {
  const load = fr(ray.createRayProGBufferLoadWGSL(), 'loadPrimaryHit').text;
  assert.match(load, /select\(h1.w, 0.04, rigid\)/);
  assert.match(load, /select\(select\(h2.r, 1.0, flags.y > 0.5\), clamp\(-h2.a - 2.0, 0.04, 1.0\), rigid\)/);
  assert.match(ray.createRayProGBufferCommonWGSL(), /hit.isRing \* 4.0 \+ hit.isWater \* 8.0/);
  for (let flags = 0; flags <= 95; flags++) {
    if ((flags & ~95) !== 0) continue;
    for (const reflection of [0, 0.01, 0.04]) for (const roughness of [0, 0.1, 0.5, 1]) {
      const u = uniforms({ flags1: { y: 1 } });
      const rigid = (flags & 64) !== 0;
      const expected = (flags & 12) === 0 && eligible(10, rigid ? 0.04 : reflection,
        rigid ? 0.1 : (flags & 2) !== 0 ? 1 : roughness, u);
      assert.equal(material(10, reflection, roughness, flags, -2.1, u), expected, String(flags));
    }
  }
  assert.equal(material(0, 0.04, 1, 0), true);
  assert.equal(material(-1, 1, 1, 0), false);
  for (const flags of [-1, 0.5, 32, 96, NaN, Infinity]) assert.equal(material(10, 1, 1, flags), false);
  for (const depth of [NaN, Infinity, -Infinity]) assert.equal(material(depth, 1, 1, 0), false);
});

test('binding layouts retain the exact 16/16/32 byte word ABI and indirect offset', () => {
  for (const source of Object.values(modules)) {
    assert.match(source, /@group\(0\) @binding\(0\) var<uniform> u: FrameUniforms/);
    assert.match(source, /@group\(2\) @binding\(0\) var<storage, read_write> skyDemandCounters/);
    assert.match(source, /@group\(2\) @binding\(1\) var<uniform> skyDemandConfig/);
    assert.match(source, /eligible: atomic<u32>, processed: atomic<u32>,\s*reserved0: atomic<u32>, reserved1: atomic<u32>/);
    assert.match(source, /width: u32, height: u32, minEligible: u32, generation: u32/);
  }
  for (const [binding, format] of [[0, 'rgba32float'], [1, 'rgba16float'], [2, 'rgba16float']]) {
    assert.match(modules.classify, new RegExp(`@group\\(1\\) @binding\\(${binding}\\).*texture_storage_2d<${format}, read>`));
  }
  assert.doesNotMatch(modules.finalize, /@group\(1\)/);
  assert.match(modules.finalize, /eligible: u32, admitted: u32, generation: u32, completion: u32,\s*x: u32, y: u32, z: u32, pad: u32/);
  assert.match(modules.finalize, /@group\(2\) @binding\(2\) var<storage, read_write> skyDemandOutput/);
});

test('partial groups use uniform barriers and only group leaders update global counters', () => {
  const main = fr(modules.classify, entries.classify).text;
  assert.match(modules.classify, /@workgroup_size\(8, 8\)/);
  assert.equal(main.match(/workgroupBarrier\(\)/g).length, 2);
  assert.doesNotMatch(selector.maskStageComments(main), /\breturn\b/);
  const tail = main.slice(main.lastIndexOf('workgroupBarrier();'));
  assert.match(tail, /if \(lane == 0u\)/);
  assert.equal(main.match(/atomicAdd\(&skyDemandCounters\./g).length, 2);
  assert.match(main, /all\(gid.xy < extent\)/);
  assert.match(main, /vec2i\(gid.xy\) \+ vec2i\(i32\(uEyeOffsetX\(\)\), 0\)/);
  assert.match(main, /extent.x <= dims.x - offset/);
  assert.equal(main.match(/textureDimensions\(skyDemandHit[12]\) == dims/g).length, 2);
  // CPU ownership model for partial stereo rectangles: every local pixel once.
  for (const [width, height, offset] of [[1, 1, 0], [9, 17, 23], [129, 130, 150]]) {
    const pixels = new Set();
    for (let y = 0; y < Math.ceil(height / 8) * 8; y++) for (let x = 0; x < Math.ceil(width / 8) * 8; x++) {
      if (x < width && y < height) pixels.add(`${x + offset},${y}`);
    }
    assert.equal(pixels.size, width * height);
  }
});

test('finalizer requires full same-view completion and positive threshold, writes all output words', () => {
  const main = fr(modules.finalize, entries.finalize).text;
  assert.match(main, /processed == skyDemandConfig.width \* skyDemandConfig.height/);
  assert.match(main, /eligible <= processed/);
  assert.match(main, /skyDemandConfig.minEligible > 0u && eligible >= skyDemandConfig.minEligible/);
  assert.match(main, /completion = select\(0u, 0x534b5931u, valid\)/);
  for (const [word, value] of [['x', 32], ['y', 16], ['z', 1]])
    assert.match(main, new RegExp(`skyDemandOutput.${word} = select\\(0u, ${value}u, admitted\\)`));
  for (const word of ['eligible', 'admitted', 'generation', 'completion', 'x', 'y', 'z', 'pad'])
    assert.equal(main.split(`skyDemandOutput.${word} =`).length, 2);
  assert.match(main, /generation = skyDemandConfig.generation/);
  const view = fr(modules.finalize, 'skyDemandViewValid').text;
  assert.match(view, /all\(res == floor\(res\)\)/);
  assert.match(view, /skyDemandConfig.width == u32\(res.x\) && skyDemandConfig.height == u32\(res.y\)/);
});

test('physical domain checks finite camera/body, enabled atmosphere and authored thickness without clamping', () => {
  const physical = fr(modules.finalize, 'skyDemandPhysicalValid').text;
  for (const term of ['radius', 'height', 'thickness', 'radial2', 'cam.x', 'cam.y', 'cam.z', 'center.x', 'center.y', 'center.z'])
    assert.ok(physical.includes(`skyDemandFinite(${term})`));
  assert.match(physical, /radius > 1.0/);
  assert.match(physical, /height >= 0.0 && height <= 0.85 \* thickness/);
  assert.match(physical, /thickness > 0.0/);
  assert.match(physical, /u.atmosphereParams.z > 0.5/);
  assert.match(physical, /radial2 > 0.0/);
  assert.doesNotMatch(physical, /max\(|clamp\(|scene|cloud|water/i);
  const source = readFileSync(new URL('../shaders/webgpu/specular-sky-demand.mjs', import.meta.url), 'utf8');
  assert.match(source, /Host must enforce dry,\s*\/\/ clear topology/);
  assert.match(source, /reset all 16 counter bytes/);
});

test('translated actual finalizer rejects partial/stale demand and emits exact indirect words', () => {
  const scalar = body(modules.finalize, entries.finalize)
    .replace('  if (any(gid != vec3u(0u))) { return; }', '')
    .replaceAll('atomicLoad(&skyDemandCounters.eligible)', 'skyDemandCounters.eligible')
    .replaceAll('atomicLoad(&skyDemandCounters.processed)', 'skyDemandCounters.processed')
    .replace(/\b(0x[\da-f]+|\d+)u\b/gi, '$1');
  const execute = new Function('skyDemandCounters', 'skyDemandConfig', 'skyDemandOutput',
    'skyDemandViewValid', 'skyDemandPhysicalValid', 'select', scalar);
  const run = ({ eligible = 4, processed = 9, threshold = 4, view = true, physical = true } = {}) => {
    const out = {};
    execute({ eligible, processed }, { width: 3, height: 3, minEligible: threshold, generation: 123 },
      out, () => view, () => physical, select);
    return Object.values(out);
  };
  assert.deepEqual(run(), [4, 1, 123, 0x534b5931, 32, 16, 1, 0]);
  for (const change of [{ processed: 8 }, { processed: 10 }, { view: false }, { eligible: 10 }]) {
    const out = run(change);
    assert.equal(out[1], 0); assert.equal(out[3], 0); assert.deepEqual(out.slice(4), [0, 0, 0, 0]);
  }
  for (const change of [{ threshold: 0 }, { threshold: 5 }, { physical: false }, { eligible: 0 }]) {
    const out = run(change);
    assert.equal(out[1], 0); assert.equal(out[3], 0x534b5931); assert.deepEqual(out.slice(4), [0, 0, 0, 0]);
  }
});

const localValidator = fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
const rootValidator = fileURLToPath(new URL('../../../../native/target/debug/wgsl-validate.exe', import.meta.url));
const validator = process.env.AIR_WGSL_VALIDATOR || [localValidator, rootValidator].find(existsSync);
test('actual Naga validates selected canonical-header modules, not GPU execution', {
  skip: !validator || !existsSync(validator) ? 'WGSL validator unavailable' : false,
}, () => {
  for (const source of Object.values(selected)) {
    const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
