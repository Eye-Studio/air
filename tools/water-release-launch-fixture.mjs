import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';
import { createWaterSecondaryGeometryWGSL } from '../shaders/webgpu/water-secondary-geometry.mjs';

const prefix = process.argv[2];
if (!prefix) throw Error('Usage: node tools/water-release-launch-fixture.mjs prefix [--zero-negative] [--legacy-negative]');
const context = vm.createContext({ window: {} });
for (const path of ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js']) {
  vm.runInContext(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), context);
}
const model = context.window.EngineWaterWaveModel;
const surface = context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL();
const geometry = createWaterSecondaryGeometryWGSL();
let advance = geometry.slice(geometry.indexOf('fn waterSecondaryLaunchAdvance('), geometry.indexOf('\nfn waterSecondarySegmentPath('));
if (process.argv.includes('--zero-negative')) advance = 'fn waterSecondaryLaunchAdvance(ro: vec3f, rd: vec3f, inWater: bool) -> vec2f { return vec2f(0.0, 1.0); }';
function sample(x, z, time) {
  const out = [0, 0, 0];
  for (const b of model.BANDS) {
    const k = model.bandWaveNumber(b), a = b.amplitude * 6;
    const ax = Math.cos(b.angle), az = Math.sin(b.angle);
    const phase = k * (ax * x + az * z) - model.bandOmega(b) * time + b.phase;
    out[0] += a * Math.sin(phase);
    out[1] += a * k * Math.cos(phase) * ax;
    out[2] += a * k * Math.cos(phase) * az;
  }
  return out;
}
const rows = [];
for (const time of [12.5, 1000, 86400]) for (const x of [-150, -90, -30, 0, 30, 90, 150]) for (const z of [-80, -20, 40, 80]) {
  const [h, dx, dz] = sample(x, z, time), n = Math.hypot(dx, 1, dz);
  const o = [x, Math.fround(h - 0.01), z], d = [dx / n, -1 / n, dz / n].map(Math.fround);
  const residual = t => o[1] - d[1] * t - sample(x - d[0] * t, z - d[2] * t, time)[0];
  let lo = 0, hi = 0.1;
  if (!(residual(lo) < 0 && residual(hi) > 0)) throw Error('Independent backward bracket missing');
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (residual(mid) < 0) lo = mid; else hi = mid;
  }
  rows.push([x, z, time, (lo + hi) / 2, ...model.BANDS.map(b => Math.fround(model.bandOmega(b) * time % (2 * Math.PI)))]);
}
const packet = Array(32).fill(0);
for (const i of [0, 1, 12, 17, 22, 28]) packet[i] = 1;
packet[4] = 210; packet[6] = 1.333; packet[7] = 1; packet[30] = 12; packet[31] = 128;
const shader = `@group(0) @binding(0) var<storage,read> inputs: array<f32>;
@group(0) @binding(1) var<storage,read> unused: array<f32>;
@group(0) @binding(2) var<uniform> config: vec4u;
@group(0) @binding(3) var<storage,read_write> outputs: array<vec4f>;
var<private> waterSurface: array<f32,32>;
var<private> sampleTime: f32;
fn uTime() -> f32 { return sampleTime; }
${surface}
${advance}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${rows.length}u) { return; }
  waterSurface = array<f32,32>(${packet.map(x => `${x}f`).join(',')});
  let i = gid.x * 8u;
  sampleTime = inputs[i + 2u];
  ${process.argv.includes('--legacy-negative') ? '' : 'waterSurface[0]=2.0; waterSurface[15]=inputs[i+4u]; waterSurface[19]=inputs[i+5u]; waterSurface[23]=inputs[i+6u]; waterSurface[27]=inputs[i+7u];'}
  let xz = vec2f(inputs[i], inputs[i+1u]);
  let wave = waterWaveSample(xz);
  let ro = vec3f(xz.x, wave.x - 0.01, xz.y);
  let rd = normalize(vec3f(wave.y, -1.0, wave.z));
  let result = waterSecondaryLaunchAdvance(ro, rd, true);
  let crossing = ro - rd * result.x;
  outputs[gid.x] = vec4f(result.y,
    select(0.0,1.0,result.x > 0.001 && abs(result.x-inputs[i+3u]) < 0.0002),
    select(0.0,1.0,abs(crossing.y-waterWaveSample(crossing.xz).x) < 0.0001), 0.0);
}`;
const input = Float32Array.from(rows.flat());
writeFileSync(`${prefix}.wgsl`, shader, { flag: 'wx' });
writeFileSync(`${prefix}.json`, JSON.stringify({ entry_point: 'main', absolute_tolerance: 0, relative_tolerance: 0,
  cases: [{ name: 'release-water-long-session', bindings: [[...new Uint32Array(input.buffer)], [0], [0,0,0,0]],
    dispatch: [Math.ceil(rows.length / 64), 1, 1], expected: rows.flatMap(() => [1,1,1,0]) }] }), { flag: 'wx' });
console.log(JSON.stringify({ cases: rows.length, scope: 'Production release shader + independent f64 path oracle; not game acceptance' }));
