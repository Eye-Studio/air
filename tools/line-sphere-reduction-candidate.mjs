// Diagnostic candidate only; production shader assembly never imports this file.
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';

export const CASE_COUNT = 4096;
const sourceFile = new URL('../shaders/webgpu/ray-line-lights.js', import.meta.url);
const hash = value => createHash('sha256').update(value).digest('hex');

export function productionSphereBody() {
  const window = {};
  vm.runInNewContext(readFileSync(sourceFile, 'utf8'), {window});
  const source = window.EngineShaderChunks.webgpuRay.createRayLineLightShadingWGSL();
  const start = source.indexOf('fn sphereLineLightVisibilityAnalytic(');
  const end = source.indexOf('\n}', start);
  if (start < 0 || end < start) throw Error('Production sphere visibility function missing');
  return source.slice(start, end + 2);
}

export function candidateSphereBody(body = productionSphereBody()) {
  const marker = '    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));';
  if (body.split(marker).length !== 2 || body.includes('if (visibility == 0.0)')) {
    throw Error('Candidate requires exactly one unchanged visibility accumulation');
  }
  return body.replace(marker, `${marker}\n    if (visibility == 0.0) { return 0.0; }`);
}

export function createSphereReductionShader({negativeThreshold = false} = {}) {
  const body = productionSphereBody();
  let candidate = candidateSphereBody(body);
  if (negativeThreshold) candidate = candidate.replace('visibility == 0.0', 'visibility <= 0.01');
  function instrument(text, name) {
    const marker = '    let s = spheres[i];';
    if (text.split(marker).length !== 2) throw Error('Sphere counter instrumentation drift');
    return text.replace('fn sphereLineLightVisibilityAnalytic(', `fn ${name}(`)
      .replace(marker, `    calls += 1u;\n${marker}`);
  }
  return `
struct Sphere { centerRadius: vec4f }
var<private> spheres: array<Sphere, 32>;
var<private> count: u32;
var<private> calls: u32;
fn sphereCount() -> i32 { return i32(count); }
@group(0) @binding(0) var<storage, read_write> outputs: array<vec4u>;
${instrument(body, 'baseline')}
${instrument(candidate, 'candidate')}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${CASE_COUNT}u) { return; }
  count = gid.x % 33u;
  let sceneCase = (gid.x / 33u) % 8u;
  for (var i = 0u; i < 32u; i++) {
    var center = vec3f(100.0 + f32(i), 5.0, 0.0);
    var radius = 0.6;
    if ((sceneCase == 1u && i == 0u) || (sceneCase == 2u && i + 1u == count)
        || (sceneCase == 4u && i == count / 2u)) {
      center = vec3f(0.0, 5.0, 0.0); radius = 1.0;
    } else if (sceneCase == 3u || sceneCase == 4u) {
      center = vec3f(1.15 + f32(i % 3u) * 0.02, 5.0, 0.0);
    } else if (sceneCase == 5u) {
      center = vec3f(0.01, 0.0, 0.0); radius = 1.0;
    } else if (sceneCase == 6u) {
      center = vec3f(0.0, -5.0, 0.0); radius = 1.0;
    } else if (sceneCase == 7u) {
      center = vec3f(0.0, 15.0, 0.0); radius = 1.0;
    }
    spheres[i].centerRadius = vec4f(center, radius);
  }
  let pos = vec3f(f32(gid.x / 264u) * 0.003, 0.0, 0.01);
  let a = vec3f(-1.0, 10.0, 0.0); let b = vec3f(1.0, 10.0, 0.0);
  calls = 0u; let before = baseline(pos, a, b); let beforeCalls = calls;
  calls = 0u; let after = candidate(pos, a, b);
  outputs[gid.x] = vec4u(bitcast<u32>(before), bitcast<u32>(after), beforeCalls, calls);
}`;
}

export function verifySphereReduction(bytes) {
  if (bytes.byteLength !== CASE_COUNT * 16) throw Error('Wrong GPU result length');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let saved = 0, partial = 0, zero = 0, clear = 0;
  for (let i = 0; i < CASE_COUNT; i++) {
    const o = i * 16;
    const before = view.getFloat32(o, true), after = view.getFloat32(o + 4, true);
    const baselineCalls = view.getUint32(o + 8, true), candidateCalls = view.getUint32(o + 12, true);
    const count = i % 33, layout = Math.floor(i / 33) % 8;
    if (!Number.isFinite(before) || before < 0 || before > 1 || !Number.isFinite(after)
        || view.getUint32(o, true) !== view.getUint32(o + 4, true)) throw Error(`Visibility mismatch case ${i}`);
    if ((count === 0 || [0, 5, 7].includes(layout)) && before !== 1) throw Error(`Clear oracle case ${i}`);
    if (count > 0 && [1, 2, 6].includes(layout) && before !== 0) throw Error(`Blocked oracle case ${i}`);
    const expectedCalls = count === 0 ? 0 : [1, 6].includes(layout) ? 1
      : layout === 4 ? Math.floor(count / 2) + 1 : count;
    if (baselineCalls !== count || candidateCalls !== expectedCalls
        || (before !== 0 && candidateCalls !== baselineCalls)) throw Error(`Call-count mismatch case ${i}`);
    saved += baselineCalls - candidateCalls;
    if (before === 0) zero++; else if (before === 1) clear++; else partial++;
  }
  if (!saved || !partial || !zero || !clear) throw Error('Missing reduction/partial/zero/clear witnesses');
  return {cases: CASE_COUNT, savedSphereTests: saved, partial, zero, clear};
}

export function verifySphereRun(directory) {
  const fixture = JSON.parse(readFileSync(resolve(directory, 'fixture.json'), 'utf8'));
  const run = JSON.parse(readFileSync(resolve(directory, 'run.json'), 'utf8'));
  const bytes = readFileSync(resolve(directory, 'output.bin'));
  const stdout = readFileSync(resolve(directory, 'stdout.log'), 'utf8');
  if (fixture.productionSourceSha256 !== hash(readFileSync(sourceFile))
      || fixture.shaderSha256 !== hash(readFileSync(resolve(directory, 'probe.wgsl')))
      || run.shaderSha256 !== fixture.shaderSha256 || run.outputSha256 !== hash(bytes)
      || run.exitCode !== 0 || !['vulkan', 'dx12'].includes(run.backend)
      || run.stdoutSha256 !== hash(stdout) || !stdout.includes(`backend=${run.backend} `)
      || !/^[a-f0-9]{64}$/.test(run.executableSha256)) throw Error('Fixture/run source or readback drift');
  return verifySphereReduction(bytes);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, directory, mode, backend] = process.argv.slice(2);
  if (!directory || !['build', 'run', 'verify'].includes(command)) throw Error('build|verify <directory> [negative], run <directory> <exe> <vulkan|dx12>');
  if (command === 'build') {
    mkdirSync(directory, {recursive: false});
    const shader = createSphereReductionShader({negativeThreshold: mode === 'negative'});
    writeFileSync(resolve(directory, 'probe.wgsl'), shader, {flag: 'wx'});
    writeFileSync(resolve(directory, 'fixture.json'), JSON.stringify({candidateOnly: true,
      productionSourceSha256: hash(readFileSync(sourceFile)), bodySha256: hash(productionSphereBody()),
      shaderSha256: hash(shader), cases: CASE_COUNT, negative: mode === 'negative'}, null, 2), {flag: 'wx'});
  } else if (command === 'run') {
    if (!['vulkan', 'dx12'].includes(backend)) throw Error('Explicit backend required');
    const executable = resolve(mode), shader = resolve(directory, 'probe.wgsl');
    const executableSha256 = hash(readFileSync(executable));
    const shaderSha256 = hash(readFileSync(shader));
    const fixture = JSON.parse(readFileSync(resolve(directory, 'fixture.json'), 'utf8'));
    if (fixture.shaderSha256 !== shaderSha256) throw Error('Fixture shader drift');
    const result = spawnSync(executable, [shader, resolve(directory, 'output.bin'), backend],
      {encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024});
    writeFileSync(resolve(directory, 'stdout.log'), result.stdout ?? '', {flag: 'wx'});
    writeFileSync(resolve(directory, 'stderr.log'), result.stderr ?? '', {flag: 'wx'});
    if (result.error || result.status !== 0) throw Error(`GPU run failed: ${result.error ?? result.stderr}`);
    if (hash(readFileSync(executable)) !== executableSha256 || hash(readFileSync(shader)) !== shaderSha256
        || !result.stdout.includes(`backend=${backend} `)) throw Error('GPU run binary/shader/backend drift');
    writeFileSync(resolve(directory, 'run.json'), JSON.stringify({executableSha256, shaderSha256,
      outputSha256: hash(readFileSync(resolve(directory, 'output.bin'))), stdoutSha256: hash(result.stdout),
      backend, exitCode: result.status}, null, 2), {flag: 'wx'});
    console.log(result.stdout.trim());
  } else {
    console.log(JSON.stringify(verifySphereRun(directory)));
  }
}
