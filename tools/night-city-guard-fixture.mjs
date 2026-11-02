import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { applyNightCityGuard } from './candidates/night-city-guard.mjs';

const f32 = Math.fround;
function smoothstep(lo, hi, x) {
  const t = Math.min(1, Math.max(0, f32(f32(x - f32(lo)) / f32(f32(hi) - f32(lo)))));
  return f32(f32(t * t) * f32(3 - f32(2 * t)));
}

export async function buildNightCityGuardFixture() {
  const { builder, source, ray } = await loadRayTransport('direct');
  const canonical = builder.functionRange(source, 'shadeInternal').text;
  const guarded = applyNightCityGuard(canonical);
  const hit = source.match(/struct Hit\s*\{[^}]*\}/)?.[0];
  if (!hit) throw Error('Canonical Hit declaration missing');
  const diffuse = builder.functionRange(source, 'softSunDiffuse').text;
  const sampleNight = builder.functionRange(source, 'sampleNightTexture').text;
  const solarUnits = ray.createSolarUnitsWGSL();
  const heights = [-0, 0, 348, 49999.99609375, 50000, 50000.00390625,
    50001, 115000, 179999.984375, 180000, 180000.015625, 200000];
  const dots = [-1, -.26, -.080001, -.08, -.079999, -0, 0, 1e-8,
    .0001, .02, .119, .1199, .12, .120001, .5, 1];
  const kinds = ['gravity', 'other', 'emissive', 'emission-threshold', 'character'];
  const inputs = [], cases = [], expectedLookup = [[], []];
  for (const height of heights) for (const ndotl of dots) for (const kind of kinds) {
    for (let mode = 0; mode < 3; mode++) {
      const id = cases.length, n = f32(ndotl), h = f32(height);
      const gravity = kind === 'other' ? 0 : 1;
      const emission = kind === 'emissive' ? .002 : kind === 'emission-threshold' ? .001 : 0;
      const values = [h, gravity, emission, id % 2 ? 1200 : 2,
        Math.sqrt(Math.max(0, 1 - n * n)), n, 0, kind === 'character' ? 1 : 0,
        id % 7 ? .13 + id % 3 * .17 : -0, id % 7 ? .7 : 0, .31, mode % 2,
        mode, mode === 2 ? 0 : 1, mode === 0 ? 0 : 1, mode % 2,
        mode === 0 ? 0 : 36, mode === 1 ? 2 : 0, 1, id % 3 ? .37 : -0,
        .06 + id % 5 * .025, .12 + id % 7 * .02, .21 + id % 3 * .04, id % 2 ? 3 : 20,
        .3, .5, .7, 0, 0, 0, 1, 0];
      const floats = new Float32Array(values);
      inputs.push(...new Uint32Array(floats.buffer));
      const eligible = gravity > .5 && !(f32(emission) > f32(.001));
      const nightSide = f32(1 - smoothstep(-.08, .12, n));
      const cityView = smoothstep(50000, 180000, h);
      expectedLookup[0].push(Number(eligible));
      expectedLookup[1].push(Number(eligible && nightSide !== 0 && cityView !== 0));
      cases.push({ kind, height: h, ndotl: n, mode, nightSide, cityView });
    }
  }
  const prelude = `${hit}
${solarUnits}
${diffuse}
struct InputRow {
  config: vec4f, normalCharacter: vec4f, colorLab: vec4f, flags: vec4f,
  lighting: vec4f, textureGround: vec4f, ro: vec4f, rd: vec4f,
}
struct FixtureUniforms {
  flags2: vec4f, playerLightPosIntensity: vec4f, playerLightColor: vec4f,
  sunDirIntensity: vec4f, atmosphereParams: vec4f,
}
@group(0) @binding(0) var<storage, read> rows: array<InputRow>;
@group(0) @binding(1) var<storage, read_write> output: array<atomic<u32>>;
var<private> row: InputRow;
var<private> rowIndex: u32;
var<private> u: FixtureUniforms;
fn uCameraHeight() -> f32 { return row.config.x; }
fn heightAboveGravityBody(pos: vec3f) -> f32 { return row.textureGround.w; }
fn uUseLabMaterials() -> f32 { return row.colorLab.w; }
fn headlampSpotFactor(pos: vec3f) -> f32 { return .8; }
fn headlampShadow(pos: vec3f, n: vec3f) -> f32 { return .4; }
fn lineLightCount() -> i32 { return 1; }
fn shadeLineLights(pos: vec3f, n: vec3f, c: vec3f, shadows: f32) -> vec3f {
  return c * .2 * select(1.0, .5, shadows > .5);
}
fn directionalShadow(pos: vec3f, n: vec3f, s: vec3f, g: f32) -> f32 { return row.lighting.w; }
fn cloudOpticalDepth(pos: vec3f, s: vec3f, t: f32) -> f32 { return 5.0; }
fn sunAtmosphereColor(pos: vec3f) -> vec3f { return vec3f(.7, .8, .9); }
fn sampleNightTexture(n: vec3f) -> vec3f {
  atomicAdd(&output[rowIndex * 8u + 3u], 1u);
  return row.textureGround.xyz;
}
`;
  const entry = `
@compute @workgroup_size(64, 1, 1)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&rows)) { return; }
  rowIndex = gid.x;
  row = rows[rowIndex];
  u = FixtureUniforms(vec4f(row.flags.x, 0, 0, 0),
    vec4f(1, 2, 5, row.lighting.y), vec4f(.7, .8, .9, 0),
    vec4f(0, 1, 0, row.lighting.x), vec4f(row.flags.y, 0, row.flags.z, 0));
  var hit: Hit;
  hit.t = row.config.w;
  hit.normal = row.normalCharacter.xyz;
  hit.color = row.colorLab.xyz;
  hit.emission = row.config.z;
  hit.isGravityBody = row.config.y;
  hit.isCharacter = row.normalCharacter.w;
  atomicStore(&output[rowIndex * 8u + 3u], 0u);
  let rgb = shadeInternal(row.ro.xyz, row.rd.xyz, hit, row.flags.w, row.lighting.z);
  atomicStore(&output[rowIndex * 8u], bitcast<u32>(rgb.x));
  atomicStore(&output[rowIndex * 8u + 1u], bitcast<u32>(rgb.y));
  atomicStore(&output[rowIndex * 8u + 2u], bitcast<u32>(rgb.z));
  atomicStore(&output[rowIndex * 8u + 4u], 0x43495459u);
}
`;
  const shaders = [canonical, guarded].map(body => prelude + body + entry);
  const lookupAtomic = '  atomicAdd(&output[rowIndex * 8u + 3u], 1u);\n';
  const stub = `fn sampleNightTexture(n: vec3f) -> vec3f {
${lookupAtomic}  return row.textureGround.xyz;
}`;
  const textureBindings = `@group(0) @binding(2) var nightTexture: texture_2d<f32>;
@group(0) @binding(3) var groundSampler: sampler;
`;
  const open = sampleNight.indexOf('{');
  if (open < 0 || sampleNight[open + 1] !== '\n') throw Error('Canonical night texture body changed');
  const countedSample = sampleNight.slice(0, open + 2) + lookupAtomic
    + sampleNight.slice(open + 2);
  const realTextureShaders = shaders.map(shader => {
    if (shader.split(stub).length !== 2) throw Error('Night texture fixture stub changed or duplicated');
    return textureBindings + shader.replace(stub, countedSample);
  });
  const costShaders = realTextureShaders.map(shader => {
    if (shader.split(lookupAtomic).length !== 2) throw Error('Night texture lookup counter changed or duplicated');
    const cost = shader.replace(lookupAtomic, '');
    if (/\batomicAdd\s*\(/.test(cost)) throw Error('Unexpected remaining cost lookup atomic');
    return cost;
  });
  return {
    shaders, realTextureShaders, costShaders, entry: 'main',
    count: cases.length, inputs, outputWordsPerRow: 8, expectedLookup, cases,
    meta: {
      canonicalSHA256: createHash('sha256').update(canonical).digest('hex'),
      sampleNightSourceSHA256: createHash('sha256').update(sampleNight).digest('hex'),
      workgroupSize: [64, 1, 1], dispatch: [Math.ceil(cases.length / 64), 1, 1],
      inputWordsPerRow: 32, inputEncoding: 'u32 bit patterns of little-endian f32; preserves signed zero',
      bindings: [
        { group: 0, binding: 0, type: 'read-only-storage', strideBytes: 128 },
        { group: 0, binding: 1, type: 'storage', strideBytes: 32 },
      ],
      realTextureExtraBindings: [
        { group: 0, binding: 2, type: 'texture', sampleType: 'float', viewDimension: '2d', multisampled: false },
        { group: 0, binding: 3, type: 'sampler', samplerType: 'filtering' },
      ],
      realTextureContract: 'realTextureShaders and costShaders use bindings 0/1 plus realTextureExtraBindings. Runner supplies the same finite texture and sampler to both arms. Input nightTexture.rgb stub values are unused by these variants.',
      costOutputContract: 'costShaders have no atomicAdd calls. RGB, completion and untouched poison retain the existing ABI; word 3 is reset to zero, NOT a lookup count. Do not validate cost outputs against expectedLookup.',
      realTextureScope: 'Actual canonical sampleNightTexture with a per-row lookup atomic; texture component numeric comparison, not full renderer acceptance.',
      costScope: 'Actual canonical sampleNightTexture without lookup atomicAdd instrumentation; component cost fixture only, no timing or full renderer claim.',
      inputFields: ['0..3 height/gravity/emission/hit.t', '4..7 normal.xyz/isCharacter',
        '8..11 color.rgb/labMaterials', '12..15 ambientMode/solarEnabled/atmosphereEnabled/mainShadows',
        '16..19 sunIntensity/playerIntensity/playerShadows/solarVisibility',
        '20..23 nightTexture.rgb/groundHeight', '24..27 ro.xyz/pad', '28..31 rd.xyz/pad'],
      outputFields: ['0..2 RGB f32 bit patterns', '3 atomic per-row night lookups (reset by shader)',
        '4 completion 0x43495459', '5..7 untouched poison'],
      completionMarker: 0x43495459, suggestedPoison: 0xdeadbeef,
      comparison: 'Compare RGB numerically (signed zeros equivalent), finite outputs, exact counters/markers/poison; no GPU equality asserted by generator.',
      expectedLookupMethod: 'Per-row f32 smoothstep and canonical emission/gravity predicates; no epsilon cutoff.',
    },
    scope: 'Actual full canonical shadeInternal versus exact city guard, real solar units/night math; deterministic finite external stubs and positive varied texture values. Not actual texture sampling, scene equivalence, timing or FPS.',
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Fresh fixture JSON output path required');
  writeFileSync(process.argv[2], JSON.stringify(await buildNightCityGuardFixture()), { flag: 'wx' });
}
