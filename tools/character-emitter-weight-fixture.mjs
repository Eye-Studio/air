import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));
const builderContext = vm.createContext({ window: {} });
vm.runInContext(readFileSync(resolve(defaultRoot, 'shaders/webgpu/ray-glass-transport-builder.js'), 'utf8'),
  builderContext, { filename: 'ray-glass-transport-builder.js' });
export const functionRange = (...args) => structuredClone(
  builderContext.window.EngineGlassTransportBuilder.functionRange(...args));
const sha = text => createHash('sha256').update(text).digest('hex');
export const legacyWeight = `fn characterEmitterWeight(interval: vec2f, x0: f32, lineLength: f32, distance: f32) -> f32 {
  return atan((x0 + lineLength * interval.y) / distance) -
    atan((x0 + lineLength * interval.x) / distance);
}`;
export const legacyFraction = `fn characterEmitterWeightFraction(weight: f32, total: f32) -> f32 {
  return clamp(weight / max(total, 1e-20), 0.0, 1.0);
}`;

export function extractCharacterEmitterHelpers(root = defaultRoot) {
  const source = readFileSync(resolve(root, 'shaders/webgpu/ray-character.js'), 'utf8');
  const context = vm.createContext({ window: {} });
  vm.runInContext(source, context, { filename: 'ray-character.js' });
  const wgsl = context.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL();
  return { angle: functionRange(wgsl, 'characterEmitterAngle').text,
    weight: functionRange(wgsl, 'characterEmitterWeight').text,
    fraction: functionRange(wgsl, 'characterEmitterWeightFraction').text,
    fast: functionRange(wgsl, 'characterBvhLineVisibilityFast').text,
    full: functionRange(wgsl, 'characterBvhLineVisibility').text,
    sourceSha256: sha(source) };
}

// Independent quadrature, not an atan/atan2 implementation of the shader.
export function emitterWeightOracle({ x0, lineLength, distance, interval }, steps = 4096) {
  [x0, lineLength, distance] = [x0, lineLength, distance].map(Math.fround);
  const [a, b] = interval.map(Math.fround);
  if (b <= a) return 0;
  if (!Number.isInteger(steps) || steps < 2 || steps % 2) throw new Error('Simpson steps must be positive and even');
  if (!(distance > 0 && lineLength > 0)) throw new Error('Oracle requires positive geometry');
  const crossing = -x0 / lineLength;
  if (crossing >= a && crossing <= b && distance / lineLength < (b - a) / 32) {
    throw new Error('Narrow zero crossing is outside this quadrature corpus');
  }
  const integrand = t => lineLength * distance / (distance * distance + (x0 + lineLength * t) ** 2);
  const h = (b - a) / steps;
  let sum = integrand(a) + integrand(b);
  for (let i = 1; i < steps; i++) sum += (i % 2 ? 4 : 2) * integrand(a + i * h);
  return sum * h / 3;
}

export function legacyWeightF32(c) {
  const f = Math.fround;
  const [x, l, d, a, b] = [c.x0, c.lineLength, c.distance, ...c.interval].map(f);
  return f(f(Math.atan(f(f(x + f(l * b)) / d))) - f(Math.atan(f(f(x + f(l * a)) / d))));
}

export function characterEmitterCases() {
  const geometries = [
    ['near', -1, 3, 2], ['crossing', -2, 4, 1],
    ['positive', 3, 2, 1], ['negative', -5, 2, 1],
    ['distant', 1e9, 10, 1], ['distant-reversed', -1e9 - 10, 10, 1],
    ['tiny-angle', 1e12, 1, 1e12], ['sub-floor-weight', 1e15, 1, 1],
  ];
  const cases = [];
  for (const scale of [1e-6, 1e-3, 1, 1e3, 1e6, 1e9, 1e12, 1e15]) {
    for (const [name, x, l, d] of geometries) {
      for (const [kind, interval] of [['full', [0, 1]], ['sub', [.2, .7]], ['zero', [.5, .5]]]) {
        const [x0, lineLength, distance] = [x * scale, l * scale, d * scale].map(Math.fround);
        cases.push({ name: `${name}/${scale}/${kind}`, x0, lineLength, distance, interval: interval.map(Math.fround) });
      }
    }
  }
  return cases;
}

export function buildCharacterEmitterWeightFixture(root = defaultRoot, {
  legacyNegative = false, legacyFractionNegative = false,
} = {}) {
  if (typeof legacyNegative !== 'boolean' || typeof legacyFractionNegative !== 'boolean'
      || (legacyNegative && legacyFractionNegative)) throw Error('Choose one boolean legacy control');
  const production = extractCharacterEmitterHelpers(root);
  const cases = characterEmitterCases();
  const expected = [], inputs = [], names = [];
  const oracleWeights = [];
  for (const c of cases) {
    const weight = emitterWeightOracle(c);
    const total = emitterWeightOracle({ ...c, interval: [0, 1] });
    const ratio = weight / total;
    const value = [weight > 0 ? 1 : 0, 1 - ratio, ratio, 0];
    const record = new Array(88).fill(0);
    record.splice(0, 12, c.x0, c.lineLength, c.distance, 0, ...c.interval,
      Math.fround(weight > 0 ? weight : total), 0, ...value.map(Math.fround));
    inputs.push(...record); expected.push(value); names.push(c.name);
    oracleWeights.push({ weight, total });
  }
  // Finite JSON inputs also construct NaN/infinity in WGSL without invalid JSON numbers.
  for (const [name, weight, total, mode] of [
    ['zero-total', 0, 0, 1], ['negative-total', 0, -1, 1],
    ['negative-weight', -1, 1, 1], ['over-bound-total', 1, 8, 1],
    ['over-bound-weight', 8, 1, 1], ['nan-total', 0, 1, 2],
    ['infinite-total', 0, 1, 3], ['nan-weight', 0, 1, 4], ['infinite-weight', 0, 1, 5],
  ]) {
    const record = new Array(88).fill(0);
    record.splice(0, 12, weight, total, 0, mode, 0, 0, 0, 0, -1, -1, -1, -1);
    inputs.push(...record); expected.push([-1, -1, -1, -1]); names.push(`invalid/${name}`);
  }
  const weight = legacyNegative ? legacyWeight : production.weight;
  const fraction = legacyNegative || legacyFractionNegative ? legacyFraction : production.fraction;
  const shader = `
struct Case { geometry: vec4f, interval: vec4f, expected: vec4f, pad: array<vec4f,19>, }
@group(0) @binding(0) var<storage,read> cases: array<Case>;
@group(0) @binding(1) var<storage,read_write> scratch: array<vec4f>;
@group(0) @binding(2) var<storage,read_write> outputs: array<vec4f>;
${production.angle}
${weight}
${fraction}
@compute @workgroup_size(64) fn seed() {}
@compute @workgroup_size(64) fn expand() {}
@compute @workgroup_size(64) fn lighting() {}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&cases)) { return; }
  let c = cases[gid.x];
  if (c.geometry.w > 0.0) {
    var w = c.geometry.x; var total = c.geometry.y;
    if (c.geometry.w == 2.0) { total = bitcast<f32>(0x7fc00000u); }
    if (c.geometry.w == 3.0) { total = bitcast<f32>(0x7f800000u); }
    if (c.geometry.w == 4.0) { w = bitcast<f32>(0x7fc00000u); }
    if (c.geometry.w == 5.0) { w = bitcast<f32>(0x7f800000u); }
    outputs[2u*gid.x+1u] = vec4f(characterEmitterWeightFraction(w,total));
    return;
  }
  let w = characterEmitterWeight(c.interval.xy,c.geometry.x,c.geometry.y,c.geometry.z);
  let total = characterEmitterWeight(vec2f(0.0,1.0),c.geometry.x,c.geometry.y,c.geometry.z);
  let fraction = characterEmitterWeightFraction(w,total);
  outputs[2u*gid.x+1u] = vec4f(w/c.interval.z,1.0-fraction,fraction,
    1.0-characterEmitterWeightFraction(total,total));
}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&cases)) { return; }
  outputs[2u*gid.x] = cases[gid.x].expected;
}`;
  return { format: 'direct-continuation-probe-v2', input_stride: 352, record_stride: 816,
    shader, inputs, expected, names, oracleWeights, legacyNegative, legacyFractionNegative,
    sourceSha256: production.sourceSha256, shaderSha256: sha(shader),
    helperSha256: sha([production.angle, production.weight, production.fraction].join('\n')),
    scope: 'Actual production scalar helpers; f64 Simpson oracle over f32 inputs. No full BVH, GPU, visual or performance acceptance.' };
}

export function buildCharacterEmitterFailureFixture({ omitNumericGuard = false, root = defaultRoot } = {}) {
  const production = extractCharacterEmitterHelpers(root);
  let wrapper = production.full;
  const edits = [];
  if (omitNumericGuard) {
    for (const removed of [
      '  if (fast < -1.5) { return -1.0; }\n',
      ' else if (value < -1.5) {\n      return -1.0;\n    }',
    ]) {
      const offset = wrapper.indexOf(removed);
      if (offset < 0 || wrapper.indexOf(removed, offset + 1) >= 0) throw new Error('Numeric guard must occur exactly once');
      edits.push({ offset, removed });
      wrapper = wrapper.slice(0, offset) + wrapper.slice(offset + removed.length);
    }
    let restored = wrapper;
    for (const { offset, removed } of [...edits].reverse()) restored = restored.slice(0, offset) + removed + restored.slice(offset);
    if (restored !== production.full) throw new Error('Numeric guard inverse did not restore actual wrapper');
  }
  const expected = [[-1, 1, 0, 0], [-1, 2, 0, 0], [1, 3, 0, 0], [1, 1, 0, 0]];
  const inputs = expected.flatMap((_, mode) => [mode, ...new Array(87).fill(0)]);
  const shader = `
struct Case { mode: vec4f, pad: array<vec4f,21>, }
@group(0) @binding(0) var<storage,read> cases: array<Case>;
@group(0) @binding(1) var<storage,read_write> scratch: array<vec4f>;
@group(0) @binding(2) var<storage,read_write> outputs: array<vec4f>;
var<private> fixtureMode: u32;
var<private> fastCallCount: u32;
var<private> pointRayCount: u32;
${production.angle}
${production.weight}
${production.fraction}
fn characterBvhLineVisibilityFast(ro: vec3f, a: vec3f, b: vec3f,
    nodes: i32, base: i32, physicalRadius: f32) -> f32 {
  fastCallCount++;
  if (fastCallCount == 1u) {
    if (fixtureMode == 0u) { return -2.0; }
    if (fixtureMode == 1u || fixtureMode == 2u) { return -1.0; }
  }
  if (fixtureMode == 1u && fastCallCount == 2u) { return -2.0; }
  return 1.0;
}
fn characterBvhHit(ro: vec3f, rd: vec3f, maxDistance: f32, nodes: i32, base: i32) -> f32 {
  pointRayCount++;
  return -1.0;
}
${wrapper}
@compute @workgroup_size(64) fn seed() {}
@compute @workgroup_size(64) fn expand() {}
@compute @workgroup_size(64) fn lighting() {}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&cases)) { return; }
  fixtureMode = u32(cases[gid.x].mode.x);
  fastCallCount = 0u; pointRayCount = 0u;
  let visibility = characterBvhLineVisibility(vec3f(0.0),vec3f(-2.0,1.0,0.0),vec3f(2.0,1.0,0.0),0,0,0.0);
  outputs[2u*gid.x+1u] = vec4f(visibility,f32(fastCallCount),f32(pointRayCount),0.0);
}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&cases)) { return; }
  let values = array<vec4f,4>(vec4f(-1.0,1.0,0.0,0.0),vec4f(-1.0,2.0,0.0,0.0),
    vec4f(1.0,3.0,0.0,0.0),vec4f(1.0,1.0,0.0,0.0));
  outputs[2u*gid.x] = values[gid.x];
}`;
  return { format: 'direct-continuation-probe-v2', input_stride: 352, record_stride: 816,
    shader, inputs, expected, names: ['parent-numeric', 'child-numeric', 'capacity-recovery', 'parent-clear'],
    omitNumericGuard, sourceSha256: production.sourceSha256, shaderSha256: sha(shader),
    wrapperSha256: sha(production.full), numericGuardEdits: edits,
    helperSha256: sha([production.angle, production.weight, production.fraction, wrapper].join('\n')),
    scope: 'Actual full wrapper with synthetic fast-query outcomes; control flow only, not mesh/solver/visual acceptance.' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [root, output, ...flags] = process.argv.slice(2);
  if (!root || !output || flags.length > 1
      || flags.some(f => !['--legacy-negative', '--legacy-fraction-negative', '--failure-flow', '--failure-flow-negative'].includes(f))) {
    throw new Error('Usage: character-emitter-weight-fixture.mjs <source-root> <fresh.json> [--legacy-negative|--legacy-fraction-negative|--failure-flow|--failure-flow-negative]');
  }
  const fixture = flags[0]?.startsWith('--failure-flow')
    ? buildCharacterEmitterFailureFixture({ root, omitNumericGuard: flags[0] === '--failure-flow-negative' })
    : buildCharacterEmitterWeightFixture(root, {
    legacyNegative: flags.includes('--legacy-negative'),
    legacyFractionNegative: flags.includes('--legacy-fraction-negative'),
  });
  writeFileSync(resolve(output), JSON.stringify(fixture), { flag: 'wx' });
  console.log(JSON.stringify({ cases: fixture.names.length, shaderSha256: fixture.shaderSha256,
    legacyNegative: fixture.legacyNegative, legacyFractionNegative: fixture.legacyFractionNegative }));
}
