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
let functions = ['orbitalRingMajorRadius', 'orbitalRingTubeRadius', 'cameraInsideOrbitalTube', 'orbitalLocalArc', 'orbitalRibCoverage', 'orbitalRibArcFootprint']
  .map(name => range(source, name).text).join('\n');
if (process.argv.includes('--peak-negative')) {
  functions = functions.replace('return clamp(area / width, 0.0, 1.0);',
    'return clamp(area / stripe, 0.0, 1.0);');
}
function overlapCoverage(phase, width) {
  if (width >= 1e6) return 0.003;
  const lo = phase - width / 2, hi = phase + width / 2;
  let area = 0;
  for (let i = Math.floor(lo / 100) - 1; i <= Math.ceil(hi / 100) + 1; i++) {
    area += Math.max(0, Math.min(hi, i * 100 + 0.15) - Math.max(lo, i * 100 - 0.15));
  }
  return area / width;
}
const cases = [];
for (const width of [0.1, 1, 10, 50, 100, 250, 1000, 1e8]) {
  for (const phase of [-100.2, -0.2, -0.15, -0.1, 0, 0.1, 0.15, 0.2, 49.9, 50, 99.8, 100.1]) {
    const a = Math.fround(phase), w = Math.fround(width);
    cases.push([a, w, overlapCoverage(a, w)]);
  }
}
const vectors = cases.map(([a,w]) => `vec2f(${a},${w})`).join(',');
const expected = cases.flatMap(([, , coverage]) => [1, coverage, 1, 1]);
const R = 6571000, radial = R - 124;
const gx = -20 * R / (radial * radial + 400);
const gz = radial * R / (radial * radial + 400);
const projectedX = gx - (gx * 0.6 + gz * 0.8) / 0.6;
const ordinaryFootprint = Math.hypot(projectedX, gz);
const shader = `
struct Frame { orbitalFrame: vec4f, }
var<private> u: Frame;
fn uGravityBodyRadius() -> f32 { return 6371000.; }
const ORBITAL_HOOP_SPACING: f32 = 100.;
${functions}
@group(0) @binding(0) var<storage,read_write> results: array<vec4f>;
@compute @workgroup_size(1)
fn probeMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${cases.length}u) { return; }
  let args = array<vec2f,${cases.length}>(${vectors})[gid.x];
  let coverage = orbitalRibCoverage(args.x,args.y);
  u.orbitalFrame = vec4f(1.,0.,124.9 + f32(gid.x % 2u) * 0.2,0.);
  let medium = cameraInsideOrbitalTube() == (gid.x % 2u == 0u);
  let p = vec3f(-124.,0.,20.);
  let localArc = orbitalLocalArc(p);
  let footprint = orbitalRibArcFootprint(p,vec3f(0.,0.,1.),vec3f(0.,1.,0.),1000.,0.001);
  let ordinary = orbitalRibArcFootprint(p,vec3f(0.6,0.,0.8),vec3f(1.,0.,0.),1000.,0.001);
  results[gid.x] = vec4f(select(0.,1.,abs(localArc-20.000377)<0.0001),coverage,
    select(0.,1.,footprint==1000000. && medium && abs(ordinary-${ordinaryFootprint})<0.00001),
    select(0.,1.,coverage>=0. && coverage<=1.));
}`;
mkdirSync(dirname(prefix), { recursive: true });
writeFileSync(prefix + '.wgsl', shader, { flag: 'wx' });
writeFileSync(prefix + '.bin', new Uint8Array(new Float32Array(expected).buffer), { flag: 'wx' });
console.log(JSON.stringify({ prefix, cases: cases.length, scope: 'production filter versus enumerated stripe overlap; local arc and grazing footprint guards' }));
