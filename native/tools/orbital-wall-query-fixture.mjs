import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const prefix = resolve(process.argv[2]);
const context = vm.createContext({window:{}});
for (const file of ['engine/ring.js','shaders/webgpu/ray-intersections.js','shaders/webgpu/ray-glass-transport-builder.js']) {
  vm.runInContext(readFileSync(resolve(root,file),'utf8'),context);
}
const source = context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL();
const range = context.window.EngineGlassTransportBuilder.functionRange;
const names = ['orbitalRingMajorRadius','orbitalRingTubeRadius','orbitalLocalDirection',
  'orbitalLocalPoint','orbitalProfile','orbitalCylinderRange','orbitalIntervalHit','intersectOrbitalTorus'];
if(source.includes('fn orbitalSurfaceResidual(')) names.push('orbitalSurfaceResidual');
let functions = names.map(n=>range(source,n).text).join('\n');
if(process.argv.includes('--no-planar-negative')) {
  const marker='  if (d.y == 0.0) {';
  const start=functions.indexOf(marker);
  if(start<0 || functions.indexOf(marker,start+1)>=0) throw new Error('Ambiguous planar negative');
  let depth=0,end=-1;
  for(let i=functions.indexOf('{',start);i<functions.length;i++) {
    if(functions[i]==='{') depth++;
    if(functions[i]==='}' && --depth===0) { end=i+1; break; }
  }
  if(end<0) throw new Error('Unterminated planar negative');
  functions=functions.slice(0,start)+functions.slice(end);
}
if(process.argv.includes('--length-residual-negative')) {
  const original=range(source,'orbitalSurfaceResidual').text;
  functions=functions.replace(original,`fn orbitalSurfaceResidual(o:vec3f,d:vec3f,t:f32)->f32 {
    let p=fma(d,vec3f(t),o);
    let distance=length(orbitalProfile(p)); let r=orbitalRingTubeRadius();
    return (distance-r)*(distance+r);
  }`);
}
if(process.argv.includes('--naive-planar-disc-negative')) {
  const block=/let norm = sqrt\(a\);[\s\S]*?let disc = gap \* \(\(R \+ offset\) \* norm \+ abs\(det\)\);/g;
  if([...functions.matchAll(block)].length!==1) throw new Error('Ambiguous discriminant negative');
  functions=functions.replace(block,'let disc = fma(-a, c, b * b);');
}
const R = 6571000, radius = 125;
const f32 = a=>a.map(Math.fround);
function signedDistance(p) {
  const rho=Math.hypot(R+p[0],p[2]);
  const cross=(p[0]*(2*R+p[0])+p[2]*p[2])/(rho+R);
  return Math.hypot(cross,p[1])-radius;
}
function oracle(o,d) {
  let t=0.05;
  for(let i=0;i<2000000;i++) {
    const p=o.map((x,j)=>x+d[j]*t), sd=signedDistance(p);
    if(Math.abs(sd)<1e-8) return t;
    // Exact torus SDF is 1-Lipschitz; this cannot skip a surface.
    t+=Math.max(Math.abs(sd)*0.85,1e-9);
    if(t>5e7) return -1;
  }
  throw new Error(`Unconverged oracle ${JSON.stringify({o,d,t})}`);
}
const cases=[];
for(const o of [[-124.9,0,0],[0,0,0],[124.9,0,0],[0,124.9,0],[126,0,0]]) {
  for(const angle of [0,0.001,0.01,0.1,0.5,1.5707963267948966,2.9,Math.PI]) {
    for(const azimuth of [0,0.7,2.1,4.2]) {
      const origin=f32(o), d=f32([Math.sin(angle)*Math.cos(azimuth),Math.sin(angle)*Math.sin(azimuth),Math.cos(angle)]);
      // Normalize the rounded direction for an independent unit-ray oracle.
      const length=Math.hypot(...d), ray=d.map(x=>x/length);
      const t=oracle(origin,ray)/length;
      cases.push({o:origin,d,t});
    }
  }
}
// Exact horizontal sections avoid the SDF oracle's asymptotic tangent limit.
function planarOracle(o,d) {
  if(Math.abs(o[1])>radius) return -1;
  const section=Math.sqrt((radius-Math.abs(o[1]))*(radius+Math.abs(o[1])));
  const roots=[];
  for(const offset of [-section,section]) {
    const a=d[0]*d[0]+d[2]*d[2],b=(R+o[0])*d[0]+o[2]*d[2];
    const h=o[0]-offset,c=h*(2*(R+offset)+h)+o[2]*o[2];
    const disc=b*b-a*c;
    if(disc<0) continue;
    const q=-b-(b>=0?1:-1)*Math.sqrt(disc);
    for(const t of [q/a,c/q]) if(t>0.05 && t<=5e7) roots.push(t);
  }
  return roots.length?Math.min(...roots):-1;
}
for(const x of [-1e-6,1e-6]) {
  const o=f32([x,125,-20000]),d=[0,0,1];
  // At the cap, x outside the centreline circle misses; inside has two roots.
  const squared=-o[0]*(2*R+o[0]);
  const t=squared<0?-1:20000-Math.sqrt(squared);
  cases.push({o,d,t});
}
for(const y of [125-2**-17,125,125+2**-17,-125+2**-17,-125,-125-2**-17]) {
  for(const z of [1,300,20000]) {
    for(const dx of [-1,1]) {
      const o=f32([-126,y,z]),d=[dx,0,0];
      cases.push({o,d,t:planarOracle(o,d)});
    }
  }
}
const v=a=>`vec3f(${a.join(',')})`;
const rows=cases.map(c=>`Case(${v(c.o)},${v(c.d)},${c.t})`).join(',\n');
let shader=`
struct Frame { orbitalFrame: vec4f, orbitalDetail: vec4f, }
var<private> u: Frame;
fn uGravityBodyRadius() -> f32 { return 6371000.; }
fn uCamPos() -> vec3f { return vec3f(0.); }
const ORBITAL_TUBE_MAX_RANGE: f32 = 50000000.;
${functions}
struct Case { origin: vec3f, ray: vec3f, expected: f32, }
@group(0) @binding(0) var<storage,read_write> results: array<vec4f>;
@compute @workgroup_size(1)
fn probeMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x>=${cases.length}u) { return; }
  u.orbitalFrame=vec4f(1.,0.,0.,0.);
  u.orbitalDetail=vec4f(0.,24.,3.,0.);
  let c=array<Case,${cases.length}>(${rows})[gid.x];
  let actual=intersectOrbitalTorus(c.origin,c.ray);
  let matching=(actual>0.)==(c.expected>0.);
  let error=select(0.,abs(actual-c.expected),c.expected>0.);
  let tolerance=max(0.002,abs(c.expected)*3e-7);
  results[gid.x]=vec4f(select(0.,1.,matching),select(0.,1.,error<=tolerance),1.,1.);
}`;
if(process.argv.includes('--diagnostic')) {
  shader=shader.replace('results[gid.x]=vec4f(select(0.,1.,matching),select(0.,1.,error<=tolerance),1.,1.);',
    'results[gid.x]=vec4f(actual,c.expected,error,tolerance);');
}
mkdirSync(dirname(prefix),{recursive:true});
writeFileSync(prefix+'.wgsl',shader,{flag:'wx'});
writeFileSync(prefix+'.bin',new Uint8Array(new Float32Array(cases.flatMap(()=>[1,1,1,1])).buffer),{flag:'wx'});
console.log(JSON.stringify({prefix,cases:cases.length,scope:'actual orbital wall intersection versus f64 SDF sphere trace; no image/FPS evidence'}));
