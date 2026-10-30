import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { DIRECTIONAL_SHADOW_FUNNEL_WGSL } from './candidates/directional-shadow-funnel.mjs';

const ORIGINAL_SHA256 = '2d4ae667d1d8eea8d1e219c5633327473e6adfdcf7cf735c438e81bbff2b427f';
const sha256 = text => createHash('sha256').update(text).digest('hex');

/** Parse data, never execute/import the test file. Pin the independent oracle. */
export function parseOriginalDirectionalShadow(testSource) {
  if (typeof testSource !== 'string' || testSource.length > 128 * 1024) throw TypeError('Bounded original test source required');
  const matches = [...testSource.matchAll(/\bconst ORIGINAL = `([^`]*)`;/g)];
  if (matches.length !== 1 || matches[0][1].includes('${')) throw Error('Expected one plain original WGSL literal');
  const original = matches[0][1].replace(/\r\n/g, '\n').trim();
  if (sha256(original) !== ORIGINAL_SHA256) throw Error('Original directional shadow SHA-256 drift');
  return original;
}

function samplingFunctions(source) {
  const chunks = [...source.matchAll(/return `([^`]*)`;/g)];
  if (chunks.length !== 1 || chunks[0][1].includes('${')) throw Error('Sampling WGSL literal drift');
  const wgsl = chunks[0][1].replace(/\r\n/g, '\n');
  return ['diskSample', 'diskBasis'].map(name => {
    const matches = [...wgsl.matchAll(new RegExp(`\\bfn ${name}\\(`, 'g'))];
    if (matches.length !== 1) throw Error('Sampling function drift: ' + name);
    const start = matches[0].index, open = wgsl.indexOf('{', start);
    let depth = 1, end = open + 1;
    while (end < wgsl.length && depth) {
      if (wgsl[end] === '{') depth++;
      if (wgsl[end] === '}') depth--;
      end++;
    }
    if (open < 0 || depth) throw Error('Sampling body drift');
    return wgsl.slice(start, end);
  }).join('\n\n');
}

const modes = [0, 0.4999999701976776, 0.5, 2.499999761581421, 2.5, 3];
const receivers = [0, 0.5, 1];
const directions = [[2, 0.25, -0.5], [0, 1, 0]];
const scenarioNames = ['clear', 'box-negative', 'box-zero', 'box-tiny-positive', 'box-below-soft-threshold',
  'box-at-soft-threshold', 'box-above-soft-threshold', 'sphere-negative', 'sphere-negative-zero',
  'sphere-zero', 'sphere-tiny-positive', 'sphere-positive', 'sphere-small-positive',
  'body-negative', 'body-negative-zero', 'body-zero', 'body-tiny-positive', 'body-positive',
  'body-small-positive', 'character-blocked', 'second-box-preempts-sphere', 'direction-dependent-body'];
const scalar = value => Number.isInteger(value) ? `${value}.0` : String(value);

const HELPERS = `
struct ProbeUniforms { flags0: vec4f, atmosphereParams: vec4f }
struct ProbeCase { mode: f32, receiver: f32, enabled: f32, scenario: u32, direction: vec3f }
struct ProbeBox { index: u32 }
struct ProbeSphere { centerRadius: vec4f }
struct ProbeHit { t: f32 }
var<private> u: ProbeUniforms;
var<private> activeCase: ProbeCase;
var<private> spheres: array<ProbeSphere, 2>;
const boxes = array<ProbeBox, 2>(ProbeBox(0u), ProbeBox(1u));
var<private> queryCount: u32;
var<private> orderChecksum: u32;

fn checksumWord(word: u32) {
  orderChecksum = (orderChecksum ^ word) * 16777619u;
}
fn recordQuery(kind: u32, ro: vec3f, rd: vec3f, extra: vec4f) {
  queryCount += 1u;
  checksumWord(kind);
  checksumWord(bitcast<u32>(ro.x)); checksumWord(bitcast<u32>(ro.y)); checksumWord(bitcast<u32>(ro.z));
  checksumWord(bitcast<u32>(rd.x)); checksumWord(bitcast<u32>(rd.y)); checksumWord(bitcast<u32>(rd.z));
  checksumWord(bitcast<u32>(extra.x)); checksumWord(bitcast<u32>(extra.y));
  checksumWord(bitcast<u32>(extra.z)); checksumWord(bitcast<u32>(extra.w));
}
fn boxCount() -> i32 { return 2; }
fn sphereCount() -> i32 { return 2; }

// Diagnostic query responses, NOT actual box/sphere/terrain/character geometry.
fn intersectBox(ro: vec3f, rd: vec3f, box: ProbeBox) -> ProbeHit {
  recordQuery(1u, ro, rd, vec4f(f32(box.index), 0.0, 0.0, 0.0));
  let distances = array<f32, 6>(-1.0, 0.0, 1e-8,
    bitcast<f32>(0x3c75c28eu), bitcast<f32>(0x3c75c28fu), bitcast<f32>(0x3c75c290u));
  let scenario = activeCase.scenario;
  if (scenario >= 1u && scenario <= 6u && box.index == 0u) { return ProbeHit(distances[scenario - 1u]); }
  if (scenario == 20u && box.index == 1u) { return ProbeHit(1.0); }
  return ProbeHit(-1.0);
}
fn probeSphereDistance() -> f32 {
  let distances = array<f32, 6>(-1.0, bitcast<f32>(0x80000000u), 0.0, 1e-8, 1.0, 0.015);
  if (activeCase.scenario >= 7u && activeCase.scenario <= 12u) { return distances[activeCase.scenario - 7u]; }
  if (activeCase.scenario == 20u) { return 1.0; }
  return -1.0;
}
fn intersectSphere(ro: vec3f, rd: vec3f, center: vec3f, radius: f32) -> f32 {
  recordQuery(2u, ro, rd, vec4f(center, radius));
  return probeSphereDistance();
}
fn directionalSphereBlock(pos: vec3f, rd: vec3f, center: vec3f, radius: f32) -> bool {
  recordQuery(3u, pos, rd, vec4f(center, radius));
  return probeSphereDistance() > 0.0;
}
fn intersectGravityBody(ro: vec3f, rd: vec3f) -> f32 {
  recordQuery(4u, ro, rd, vec4f(0.0));
  let distances = array<f32, 6>(-1.0, bitcast<f32>(0x80000000u), 0.0, 1e-8, 1.0, 0.015);
  if (activeCase.scenario >= 13u && activeCase.scenario <= 18u) { return distances[activeCase.scenario - 13u]; }
  if (activeCase.scenario == 21u && rd.x > 0.0) { return 1.0; }
  return -1.0;
}
fn characterShadowBlocked(ro: vec3f, rd: vec3f, limit: f32) -> bool {
  recordQuery(5u, ro, rd, vec4f(limit, 0.0, 0.0, 0.0));
  return activeCase.scenario == 19u;
}
`;

/** Fixed inputs embedded in one module, one result-only storage binding.
 * Per case: results[2*i] old, results[2*i+1] candidate, each vec4u is
 * [visibility f32 bits, query count, ordered argument checksum, 1234].
 * Query checksums are finite diagnostics, not collision-free trace proofs.
 */
export async function buildDirectionalShadowFunnelFixture() {
  const original = parseOriginalDirectionalShadow(await readFile(new URL('../tests/directional-shadow-funnel.test.mjs', import.meta.url), 'utf8'));
  const sampling = samplingFunctions(await readFile(new URL('../shaders/webgpu/ray-shadow-sampling.js', import.meta.url), 'utf8'));
  const labels = [];
  for (const mode of modes) for (const receiver of receivers) for (const direction of directions) {
    for (let scenario = 0; scenario < scenarioNames.length; scenario++) for (const enabled of [0, 1]) {
      labels.push(Object.freeze({ mode, receiver, direction: Object.freeze([...direction]),
        scenario, label: scenarioNames[scenario], enabled }));
    }
  }
  const caseCount = labels.length;
  if (caseCount !== 1584) throw Error('Fixed directional fixture count drift');
  const cases = labels.map(c => `  ProbeCase(${scalar(c.mode)}, ${scalar(c.receiver)}, ${scalar(c.enabled)}, ${c.scenario}u, vec3f(${c.direction.map(scalar).join(', ')}))`).join(',\n');
  const source = `${HELPERS}
${sampling}
const CASE_COUNT = ${caseCount}u;
const CASES = array<ProbeCase, ${caseCount}>(
${cases}
);
${original.replace('fn directionalShadow(', 'fn directionalShadowOld(')}
${DIRECTIONAL_SHADOW_FUNNEL_WGSL.replace('fn directionalShadow(', 'fn directionalShadowFunnel(')}
@group(0) @binding(0) var<storage, read_write> results: array<vec4u>;
@compute @workgroup_size(32)
fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= CASE_COUNT) { return; }
  if (arrayLength(&results) < CASE_COUNT * 2u) { return; }
  activeCase = CASES[gid.x];
  u.flags0 = vec4f(0.0, activeCase.enabled, activeCase.mode, 0.0);
  u.atmosphereParams = vec4f(0.0, 0.01, 0.0, 0.0);
  spheres[0] = ProbeSphere(vec4f(110.0, 5.0, 0.5, 0.5));
  spheres[1] = ProbeSphere(vec4f(120.0, 10.0, 2.0, 0.75));
  let pos = vec3f(100.0, -12.0, 0.5);
  let normal = vec3f(0.2, 1.0, -0.3);
  queryCount = 0u; orderChecksum = 2166136261u;
  let oldVisibility = directionalShadowOld(pos, normal, activeCase.direction, activeCase.receiver);
  results[gid.x * 2u] = vec4u(bitcast<u32>(oldVisibility), queryCount, orderChecksum, 1234u);
  queryCount = 0u; orderChecksum = 2166136261u;
  let newVisibility = directionalShadowFunnel(pos, normal, activeCase.direction, activeCase.receiver);
  results[gid.x * 2u + 1u] = vec4u(bitcast<u32>(newVisibility), queryCount, orderChecksum, 1234u);
}
`;
  return Object.freeze({ schema: 1, source, caseCount, workgroupSize: 32, workgroups: Math.ceil(caseCount / 32),
    resultVectorsPerCase: 2, resultStrideBytes: 32, resultByteLength: caseCount * 32,
    resultLayout: Object.freeze(['visibilityBits', 'queryCount', 'orderChecksum', 'sentinel1234']),
    labels: Object.freeze(labels), provenance: Object.freeze({ originalSHA256: ORIGINAL_SHA256,
      candidateSHA256: sha256(DIRECTIONAL_SHADOW_FUNNEL_WGSL), samplingSHA256: sha256(sampling) }),
    scope: 'Diagnostic old/candidate directional-shadow control and arithmetic fixture with explicit geometry stubs; NOT whole geometry, scene, visual or performance equivalence.' });
}
