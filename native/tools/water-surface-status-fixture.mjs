import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import vm from 'node:vm';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const prefix = resolve(process.argv[2] || '.air-agents/water-surface-status');
const context = { window: {} };
for (const file of ['engine/water/wave-model.js','shaders/webgpu/ray-water.js']) {
  vm.runInNewContext(readFileSync(resolve(root,file),'utf8'),context);
}
let source = context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL();
// Only the test budget changes; production marching/root equations remain exact.
const budget = 'return u32(clamp(waterSurface[31], 128.0, 256.0));';
if (source.split(budget).length !== 2) throw new Error('Budget policy changed');
source = source.replace(budget, 'return u32(waterSurface[31]);');
if (process.argv.includes('--negative')) {
  source = source.replace('return waterSurfaceQueryExhausted(unresolvedStart, end);', 'return waterSurfaceQueryMiss();');
}
const wave = context.window.EngineWaterSurfaceReference.sampleWaves({x:0,z:0,time:0,storm:1,windSpeed:12});
const expected = [
  [1,2,0,1], [2,-1,0,0], [2,-1,0,0], [2,-1,0,0],
  [4,-1,0,0], [4,-1,0,0], [4,-1,0,0], [1,3-wave.height,0,1],
  [3,-1,1,0], [2,-1,0,0], [4,-1,0,0],
];
source = `var<private> waterSurface: array<f32,32>;
fn uTime() -> f32 { return 0.0; }
${source}
@group(0) @binding(0) var<storage,read_write> results: array<vec4f>;
@compute @workgroup_size(1)
fn probeMain(@builtin(global_invocation_id) gid: vec3u) {
  let id = gid.x;
  if (id >= ${expected.length}u) { return; }
  waterSurface[0]=1.; waterSurface[1]=1.; waterSurface[4]=50.;
  waterSurface[12]=1.; waterSurface[17]=1.; waterSurface[22]=1.;
  waterSurface[28]=1.; waterSurface[31]=128.;
  var ro=vec3f(0.,2.,0.); var rd=vec3f(0.,-1.,0.);
  if (id==1u) { rd.y=1.; }
  if (id==2u) { waterSurface[1]=0.; }
  if (id==3u) { ro.x=100.; }
  if (id==4u) { waterSurface[4]=-1.; }
  if (id==5u) { rd=vec3f(0.); }
  if (id==6u) { ro.x=bitcast<f32>(0x7fc00000u); }
  if (id>=7u) { waterSurface[7]=1.; waterSurface[30]=12.; ro.y=3.; }
  if (id==8u || id==9u) { waterSurface[31]=0.; }
  if (id==9u) { ro.y=10.; rd.y=1.; }
  if (id==10u) { waterSurface[7]=bitcast<f32>(0x7fc00000u); }
  let q=queryWaterSurface(ro,rd);
  let compatible=intersectWaterSurface(ro,rd);
  var interval=0.;
  if (q.status==WATER_SURFACE_EXHAUSTED && q.unresolved.x>=waterSurfaceRayMinT()
    && q.unresolved.y>=q.unresolved.x && waterSurfaceFinite(q.unresolved.y)) { interval=1.; }
  results[id]=vec4f(f32(q.status),q.hit.x,interval,select(0.,1.,compatible.x>0.));
}`;
mkdirSync(dirname(prefix),{recursive:true});
writeFileSync(prefix+'.wgsl',source,{flag:'wx'});
writeFileSync(prefix+'.bin',new Uint8Array(new Float32Array(expected.flat()).buffer),{flag:'wx'});
console.log(JSON.stringify({prefix,cases:expected.length,scope:'exact query, controlled iteration budget; not scene or FPS acceptance'}));
