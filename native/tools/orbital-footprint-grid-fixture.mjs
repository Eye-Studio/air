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
let functions = ['orbitalRingMajorRadius', 'orbitalRibArcFootprint'].map(n => range(source, n).text).join('\n');
if (process.argv.includes('--no-projection-negative')) {
  const marker = 'gradient - normal * (dot(gradient, ray) / incidence)';
  if (!functions.includes(marker)) throw new Error('Negative control no longer matches production');
  functions = functions.replace(marker, 'gradient');
}
const dot = (a,b) => a.reduce((s,x,i) => s+x*b[i],0);
const scale = (a,s) => a.map(x=>x*s);
const add = (a,b) => a.map((x,i)=>x+b[i]);
const unit = a => scale(a,1/Math.hypot(...a));
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const f32 = a => a.map(Math.fround);
const R = 6571000;
const arc = p => R*Math.atan2(p[2],R+p[0]);
const cases = [];
for (const z of [-20000,-300,-20,0,20,300,20000]) {
  for (const incidence of [0.02,0.1,0.5,0.95]) {
    for (const azimuth of [0,0.7,2.1,4.2]) {
      const p = f32([-124,31,z]);
      const ray = f32(unit([0.2,0.1,1]));
      const e1 = unit(cross(ray,[0,1,0])), e2 = unit(cross(ray,e1));
      const tangent = add(scale(e1,Math.cos(azimuth)),scale(e2,Math.sin(azimuth)));
      const normal = f32(add(scale(ray,incidence),scale(tangent,Math.sqrt(1-incidence**2))));
      const distance = Math.fround(1000), angle = Math.fround(0.001);
      const origin = add(p,scale(ray,-distance));
      // Independent central differences: intersect perturbed rays with the
      // physical tangent plane, then measure exact f64 planetary arc changes.
      const sample = (basis,e) => {
        const q = add(ray,scale(basis,e));
        const t = dot(normal,add(p,scale(origin,-1)))/dot(normal,q);
        return arc(add(origin,scale(q,t)));
      };
      const epsilon = 1e-6;
      const derivatives = [e1,e2].map(e => (sample(e,epsilon)-sample(e,-epsilon))/(2*epsilon));
      const expected = angle*Math.hypot(...derivatives);
      if (!(expected>0 && Number.isFinite(expected))) throw new Error('Invalid finite-difference oracle');
      cases.push({p,ray,normal,distance,angle,expected});
    }
  }
}
const v = a => `vec3f(${a.join(',')})`;
const rows = cases.map(c=>`Case(${v(c.p)},${v(c.ray)},${v(c.normal)},${c.distance},${c.angle},${c.expected})`).join(',\n');
const shader = `
fn uGravityBodyRadius() -> f32 { return 6371000.; }
const ORBITAL_HOOP_SPACING: f32 = 100.;
${functions}
struct Case { p: vec3f, ray: vec3f, normal: vec3f, distance: f32, angle: f32, expected: f32, }
@group(0) @binding(0) var<storage,read_write> results: array<vec4f>;
@compute @workgroup_size(1)
fn probeMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${cases.length}u) { return; }
  let c = array<Case,${cases.length}>(${rows})[gid.x];
  let actual = orbitalRibArcFootprint(c.p,c.ray,c.normal,c.distance,c.angle);
  results[gid.x] = vec4f(1.,actual/c.expected,1.,1.);
}`;
mkdirSync(dirname(prefix),{recursive:true});
writeFileSync(prefix+'.wgsl',shader,{flag:'wx'});
writeFileSync(prefix+'.bin',new Uint8Array(new Float32Array(cases.flatMap(()=>[1,1,1,1])).buffer),{flag:'wx'});
console.log(JSON.stringify({prefix,cases:cases.length,scope:'production cone footprint versus independent f64 perturbed-ray tangent-plane intersections; no scene/FPS evidence'}));
