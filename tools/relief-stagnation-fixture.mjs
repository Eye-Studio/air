import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

export function buildReliefStagnationFixture() {
  const scope = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8'), scope);
  const source = scope.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
  const begin = source.indexOf('fn intersectGlobalReliefDistance(');
  const open = source.indexOf('{', begin);
  if (begin < 0 || open < begin) throw Error('Missing production relief root');
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  if (depth) throw Error('Unclosed production relief root');
  const candidate = source.slice(begin, end);
  const guard = 'if (!retryConservative && tNext == t) { return miss; }';
  if (candidate.split(guard).length !== 2) throw Error('Changed stagnation policy');
  const reference = candidate.replace(guard, '').replace('fn intersectGlobalReliefDistance(', 'fn originalReliefDistance(');
  const constants = ['GLOBAL_RELIEF_MAX_STEPS', 'GLOBAL_RELIEF_OVERRELAX'].map(name => {
    const match = source.match(new RegExp(`const ${name}: [^;]+;`));
    if (!match) throw Error('Missing relief constant ' + name);
    return match[0];
  }).join('\n');
  const cases = [];
  for (const version of [1, 3, 4]) for (const mode of [0, 1, 2, 3]) for (const bound of [1, 5, 100000])
    cases.push([4096, 8192, bound, mode], [version, 0, 0, 0]);
  const code = `${constants}
@group(0) @binding(0) var<storage, read> cases: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> results: array<vec4f>;
var<private> globalRelief: array<f32, 7>;
var<private> current: vec4f;
var<private> calls: u32;
fn globalReliefEnabled() -> bool { return true; }
fn uGravityBodyRadius() -> f32 { return 6371000.0; }
fn uCamPos() -> vec3f { return vec3f(0.0, 6371000.0, 0.0); }
fn uBodyCenter() -> vec3f { return vec3f(0.0); }
fn uCameraHeight() -> f32 { return 0.0; }
fn intersectGravityBodyShellRange(ro: vec3f, rd: vec3f, radius: f32) -> vec2f { return current.xy; }
fn globalReliefTraceSample(pos: vec3f, rd: vec3f, tangentSpeed: f32) -> vec4f {
  calls++;
  var field = 1.0;
  if (current.w == 1.0) { field = -1.0; }
  if (current.w == 2.0) { field = 5000.0 - pos.x; }
  if (current.w == 3.0) { field = abs(pos.x - 5000.0) - 0.5; }
  return vec4f(field, current.z, 1e30, 1.0);
}
${reference}
${candidate}
@compute @workgroup_size(32)
fn probe(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= arrayLength(&cases) / 2u) { return; }
  current = cases[i * 2u];
  globalRelief[0] = cases[i * 2u + 1u].x;
  globalRelief[4] = -12000.0;
  globalRelief[5] = 10000.0;
  globalRelief[6] = current.z;
  calls = 0u;
  let original = originalReliefDistance(vec3f(0.0), vec3f(1.0, 0.0, 0.0), 0.01, current.y);
  let originalCalls = calls;
  calls = 0u;
  let candidate = intersectGlobalReliefDistance(vec3f(0.0), vec3f(1.0, 0.0, 0.0), 0.01, current.y);
  results[i] = vec4f(original, candidate, f32(originalCalls), f32(calls));
}`;
  return { scope: 'Production root control flow with synthetic finite field; not terrain quality or frame cost', code, cases: cases.flat() };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Fresh fixture JSON output required');
  writeFileSync(process.argv[2], JSON.stringify(buildReliefStagnationFixture()), { flag: 'wx' });
}
