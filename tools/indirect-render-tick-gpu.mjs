import {mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {runNumericGpuFixture} from './indirect-energy-gpu.mjs';
import {sampleIndirectDirection} from './research/stratified-indirect-sampler.mjs';

export async function buildIndirectRenderTickFixture() {
  const {ray, builder, manifest} = await loadRayTransport('glass');
  const actual = manifest.buildRayPassWGSL(ray, 'indirect', {maxSpheres: 32});
  const functions = ['pathMixBits', 'pathCosineSample', 'pathIndirect']
    .map(name => builder.functionRange(actual, name).text).join('\n');
  const cases = [[0, 1], [0, 2], [0, 3], [0, 4], [1000, 2], [0, 16777215],
    [0, 0], [0.5, 0], [0, 31], [0, 2]];
  const source = `
struct Frame { prevCamUp: vec4f }
struct Hit { t: f32, emission: f32, reflectivity: f32, color: vec3f, normal: vec3f }
@group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
var<private> u: Frame;
var<private> time: f32;
var<private> rays: u32;
fn uTime() -> f32 { return time; }
fn uResolution() -> vec2f { return vec2f(64); }
fn diskBasis(n: vec3f) -> mat3x3f { return mat3x3f(vec3f(1,0,0), vec3f(0,1,0), vec3f(0,0,1)); }
fn traceScene(ro: vec3f, rd: vec3f) -> Hit { rays = rays + 1u; var h: Hit; h.t = -1.0; return h; }
fn secondaryBounceRadiance(ro: vec3f, rd: vec3f, h: Hit) -> vec3f { return rd * 0.5 + vec3f(0.5); }
${functions}
@compute @workgroup_size(64) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${cases.length}u) { return; }
  let cases = array<vec2f, ${cases.length}>(${cases.map(c => `vec2f(${c[0]}.0, ${c[1]}.0)`.replace('0.5.0', '0.5')).join(', ')});
  time = cases[gid.x].x; u.prevCamUp = vec4f(0, 0, 0, cases[gid.x].y); rays = 0u;
  var h: Hit; h.t = 1.0; h.color = vec3f(1); h.normal = vec3f(0,0,1);
  results[gid.x * 2u] = vec4f(pathIndirect(vec3f(0), vec3f(0,0,1), h, vec2f(0.5)), 1);
  results[gid.x * 2u + 1u] = vec4f(f32(rays), 0, 0, 1);
}
`;
  const expected = cases.flatMap(([time, serial]) => {
    const tick = serial > 0 ? serial - 1 : Math.floor(time * 60);
    const color = [0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const direction = sampleIndirectDirection([32, 32], tick, i, false);
      for (let k = 0; k < 3; k++) color[k] += (direction[k] * 0.5 + 0.5) * 0.25;
    }
    return [...color, 1, 4, 0, 0, 1];
  });
  return {source, mutant: source.replace('if (u.prevCamUp.w >= 1.0)', 'if (false)'),
    expected, workgroups: 1, controlName: 'time-only-control',
    scope: 'Actual staged indirect sampler/path bodies, controlled miss radiance; frozen-time serial, eye-repeat, max serial and zero-sentinel controls. Not full-scene image or FPS.'};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dawn, output] = process.argv.slice(2);
  await mkdir(output);
  await runNumericGpuFixture(dawn, output, await buildIndirectRenderTickFixture());
}
