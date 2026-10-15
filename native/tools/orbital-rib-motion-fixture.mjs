import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const prefix = resolve(process.argv[2]);
const context = vm.createContext({ window: {} });
for (const file of ['engine/ring.js', 'shaders/webgpu/ray-intersections.js', 'shaders/webgpu/ray-glass-transport-builder.js']) {
  vm.runInContext(readFileSync(resolve(root, file), 'utf8'), context);
}
const source = context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL();
const range = context.window.EngineGlassTransportBuilder.functionRange;
const names = ['orbitalRingMajorRadius', 'orbitalRingTubeRadius', 'orbitalLocalDirection',
  'orbitalLocalPoint', 'orbitalProfile', 'intersectOrbitalHoops', 'intersectOrbitalRib', 'orbitalRibDiskRange'];
if (source.includes('fn orbitalLocalSin(')) names.push('orbitalLocalSin');
let functions = names.map(name => range(source, name).text).join('\n');
if (process.argv.includes('--native-trig-negative')) {
  functions = functions.replace(range(source, 'orbitalLocalSin').text,
    'fn orbitalLocalSin(angle: f32) -> f32 { return sin(angle); }');
}
const count = 128;
const R = 6571000;
const golden = [];
for (let i = 0; i < count; i++) {
  const phase = Math.fround(10 + Math.fround(i * Math.fround(0.1)));
  const phi = (100 - phase) / R;
  const t = (R - Math.fround(124.9)) * Math.tan(phi) - 0.15 / Math.cos(phi);
  golden.push(1, t, 1, 1);
}
const shader = `
struct Frame { orbitalFrame: vec4f, orbitalDetail: vec4f, }
var<private> u: Frame;
fn uCamPos() -> vec3f { return vec3f(0.); }
fn uGravityBodyRadius() -> f32 { return 6371000.; }
const ORBITAL_HOOP_SPACING: f32 = 100.;
${functions}
@group(0) @binding(0) var<storage,read_write> results: array<vec4f>;
@compute @workgroup_size(1)
fn probeMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${count}u) { return; }
  u.orbitalFrame = vec4f(1.,0.,-124.9,0.);
  u.orbitalDetail = vec4f(10. + f32(gid.x) * 0.1,24.,3.,0.);
  let t = intersectOrbitalHoops(vec3f(0.),vec3f(0.,0.,1.));
  results[gid.x] = vec4f(1.,t,1.,1.);
}`;
mkdirSync(dirname(prefix), { recursive: true });
writeFileSync(prefix + '.wgsl', shader, { flag: 'wx' });
writeFileSync(prefix + '.bin', new Uint8Array(new Float32Array(golden).buffer), { flag: 'wx' });
console.log(JSON.stringify({ prefix, cases: count, scope: 'production rib intersections at 10cm camera increments; f64 plane oracle' }));
