import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createWaterSecondaryGeometryWGSL } from '../../shaders/webgpu/water-secondary-geometry.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const prefix = resolve(process.argv[2] || '.air-agents/water-downward-grid');
const context = { window: {} };
for (const file of ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js']) {
  vm.runInNewContext(readFileSync(resolve(root, file), 'utf8'), context);
}
const source = context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL();
const count = 32 * 32;
const launch = process.argv.includes('--launch');
const rotated = process.argv.includes('--rotated');
let secondarySource = createWaterSecondaryGeometryWGSL();
if (process.argv.includes('--negative')) {
  const policy = 'let pathTolerance = waterRootDistanceTolerance();';
  if (secondarySource.split(policy).length !== 2) throw new Error('Path tolerance policy changed');
  secondarySource = secondarySource.replace(policy, 'let pathTolerance = 1.0e-6;');
}
if (process.argv.includes('--zero-advance')) {
  const policy = 'return vec2f(candidateT, 1.0);';
  if (secondarySource.split(policy).length !== 2) throw new Error('Path return policy changed');
  secondarySource = secondarySource.replace(policy, 'return vec2f(0.0, 1.0);');
}
// The eye is 3.82m above the instantaneous field. Every sampled ray points
// downward, and is below the global height minimum before leaving the disk.
// Continuity proves a crossing, independently of the production marching code.
const cameraWave = context.window.EngineWaterSurfaceReference.sampleWaves({
  x: 0, z: -73.5, time: 12.5, storm: 1, windSpeed: 12,
});
if (!(cameraWave.height < 2)) throw new Error('Grid admission proof no longer holds');
const wgsl = `var<private> waterSurface: array<f32,32>;
fn uTime() -> f32 { return 12.5; }
${source}
${launch ? `struct Hit {
  t:f32,normal:vec3f,color:vec3f,reflectivity:f32,roughness:f32,emission:f32,
  isGravityBody:f32,isCharacter:f32,isRing:f32,isWater:f32,uv:vec2f,sphereId:f32,
}
fn traceOpaqueSceneEx(ro:vec3f,rd:vec3f,mode:f32)->Hit{var h:Hit;h.t=-1.;return h;}
${secondarySource}` : ''}
@group(0) @binding(0) var<storage,read_write> results: array<vec4f>;
@compute @workgroup_size(1)
fn probeMain(@builtin(global_invocation_id) gid: vec3u) {
  let id=gid.x; if(id>=${count}u){return;}
  waterSurface[0]=1.; waterSurface[1]=1.; waterSurface[3]=-1.; waterSurface[4]=210.;
  waterSurface[7]=1.; waterSurface[12]=1.; waterSurface[17]=1.; waterSurface[22]=1.;
  waterSurface[6]=1.333;
  waterSurface[28]=1.; waterSurface[30]=12.; waterSurface[31]=128.;
  ${rotated ? `
  waterSurface[17]=${Math.sin(23 * Math.PI / 180)};
  waterSurface[18]=${Math.cos(23 * Math.PI / 180)};
  waterSurface[21]=${-Math.cos(23 * Math.PI / 180)};
  waterSurface[22]=${Math.sin(23 * Math.PI / 180)};
  let origin=-waterUp()+73.5*waterSouth();
  waterSurface[8]=origin.x;waterSurface[9]=origin.y;waterSurface[10]=origin.z;` : ''}
  let uv=(vec2f(f32(id%32u),f32(id/32u))+0.5)/32.*2.-1.;
  let forward=normalize(vec3f(0.,-8.,3.));
  let up=normalize(vec3f(0.,3.,8.));
  let localRd=normalize(forward+uv.x*0.7002075382*(1690./1160.)*vec3f(1.,0.,0.)+uv.y*0.7002075382*up);
  let rd=localRd.x*waterEast()+localRd.y*waterUp()+localRd.z*waterSouth();
  let ro=${rotated ? 'vec3f(0.)' : 'vec3f(0.,1.,-73.5)'};
  let q=queryWaterSurface(ro,rd);
  ${launch ? `
  if(q.status!=WATER_SURFACE_HIT){results[id]=vec4f(f32(q.status),0.,0.,0.);return;}
  let pos=ro+rd*q.hit.x;
  var reflectDir:vec3f;var transmitDir:vec3f;var f:f32;var exiting:bool;
  let hasTransmit=waterSecondaryDielectric(rd,q.hit.yzw,waterSurface[6],&reflectDir,&transmitDir,&f,&exiting);
  let transmitted=waterSecondaryLaunch(pos,true);
  let advance=waterSecondaryLaunchAdvance(transmitted.xyz,transmitDir,true);
  let reflected=waterSecondaryLaunch(pos,false);
  // An independent flat 10um path must remain nonzero. Validity flags alone
  // would incorrectly accept a fallback returning zero travel for every ray.
  waterSurface[3]=0.;waterSurface[8]=0.;waterSurface[9]=0.;waterSurface[10]=0.;
  waterSurface[17]=1.;waterSurface[18]=0.;waterSurface[21]=0.;waterSurface[22]=1.;
  waterSurface[30]=0.;
  let flat=waterSecondaryLaunchAdvance(vec3f(0.,-1e-5,0.),vec3f(0.,-1.,0.),true);
  let flatCorrect=flat.y>0.5 && flat.x>0. && abs(flat.x-1e-5)<1e-8;
  results[id]=vec4f(1.,transmitted.w,advance.y,reflected.w*select(0.,1.,flatCorrect));
  ` : `
  results[id]=vec4f(f32(q.status),0.,0.,0.);
  `}
}
`;
const golden = new Float32Array(count * 4);
for (let id = 0; id < count; id++) {
  golden[id * 4] = 1;
  if (launch) golden.fill(1, id * 4, id * 4 + 4);
}
mkdirSync(dirname(prefix), { recursive: true });
writeFileSync(prefix + '.wgsl', wgsl, { flag: 'wx' });
writeFileSync(prefix + '.bin', new Uint8Array(golden.buffer), { flag: 'wx' });
console.log(JSON.stringify({ prefix, rays: count, scope: 'guaranteed-crossing downward rays, actual root factory; not full scene' }));
