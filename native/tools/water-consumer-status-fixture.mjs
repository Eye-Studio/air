import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createWaterSecondaryGeometryWGSL } from '../../shaders/webgpu/water-secondary-geometry.mjs';

// Controlled query results exercise both real consumers, not the numeric root solver.
const cases = [
  { query: 3, opaque: -1, expected: 3 },
  { query: 3, opaque: 2, expected: 1 },
  { query: 3, opaque: 3, expected: 3 },
  { query: 3, opaque: 4, expected: 3 },
  { query: 4, opaque: 2, expected: 4 },
  { query: 2, opaque: -1, expected: 2 },
  { query: 2, opaque: 4, expected: 1 },
  { query: 1, opaque: 2, expected: 1 },
  { query: 1, opaque: 3, expected: 1 },
  { query: 1, opaque: 5, expected: 1, split: true },
  { query: 3, opaque: -1, expected: 4, radial: 'before' },
  { query: 3, opaque: -1, expected: 3, radial: 'equal' },
  { query: 3, opaque: -1, expected: 3, radial: 'after' },
  { query: 1, opaque: -1, expected: 4, malformed: true },
  { query: 3, opaque: 2, expected: 4, malformedLo: true },
];
const prefix = resolve(process.argv[2] || '.air-agents/water-consumer-status');
const expected = [];
const controls = [];
for (const item of cases) {
  for (let mode = 0; mode < (item.split ? 3 : 2); mode++) {
    const index = expected.length;
    const child = mode === 1;
    const radial = Boolean(item.radial);
    controls.push(`case ${index}u: {
      queryStatus=${item.query}u; opaqueT=${item.opaque}.; mode=${mode}u;
      ${item.split ? 'splitQuery=true; rd=vec3f(0.,-1.,0.);' : ''}
      ${item.malformed ? 'waveT=-1.;' : ''}
      ${item.malformedLo ? 'unresolvedLo=bitcast<f32>(0x7f800000u);' : ''}
      ${radial ? `inWater=true; waterSurface[4]=2.; rd=normalize(vec3f(1.,-1.,0.));
      let launch=waterSecondaryLaunch(ro,true);
      unresolvedLo=waterSecondaryRadialExitT(launch.xyz,rd) ${item.radial === 'before' ? '+ 0.5' : item.radial === 'after' ? '- 0.5' : ''};` : ''}
    }`);
    let status = item.expected;
    let path = child ? 7 : 0;
    let hitT = status === 1 ? item.opaque : -1;
    if (item.split) {
      if (child) { status = 3; hitT = 3; }
      else if (mode === 2) { path = 5 + 1e-5; }
    }
    if (radial && item.radial === 'before') path += 2 * Math.SQRT2 + 1e-5 * Math.SQRT2;
    expected.push([status, path, hitT, 1]);
  }
}
const source = `
struct Hit {
  t: f32, normal: vec3f, color: vec3f, reflectivity: f32, roughness: f32,
  emission: f32, isGravityBody: f32, isCharacter: f32, isRing: f32,
  isWater: f32, uv: vec2f, sphereId: f32,
}
const WATER_SURFACE_HIT: u32 = 1u;
const WATER_SURFACE_MISS: u32 = 2u;
const WATER_SURFACE_EXHAUSTED: u32 = 3u;
const WATER_SURFACE_INVALID: u32 = 4u;
struct WaterSurfaceQuery { status: u32, hit: vec4f, unresolved: vec2f }
var<private> waterSurface: array<f32,32>;
var<private> queryStatus: u32;
var<private> opaqueT: f32;
var<private> waveT: f32;
var<private> unresolvedLo: f32;
var<private> queryCalls: u32;
var<private> splitQuery: bool;
fn waterUp() -> vec3f { return vec3f(0.,1.,0.); }
fn waterLocal(p: vec3f) -> vec3f { return p; }
fn waterLocalDirection(d: vec3f) -> vec3f { return d; }
fn waterWaveSample(p: vec2f) -> vec3f { return vec3f(0.); }
fn waterWaveCurvatureBound() -> f32 { return 0.; }
fn waterRootDistanceTolerance() -> f32 { return 0.0005; }
fn waterSurfaceFinite(v: f32) -> bool {
  return v==v && abs(v)<=bitcast<f32>(0x7f7fffffu);
}
fn queryWaterSurface(ro: vec3f, rd: vec3f) -> WaterSurfaceQuery {
  var status=queryStatus;
  queryCalls++;
  if(splitQuery && queryCalls>1u){status=WATER_SURFACE_MISS;}
  ${process.argv.includes('--negative') ? 'if(status==WATER_SURFACE_EXHAUSTED){status=WATER_SURFACE_MISS;}' : ''}
  return WaterSurfaceQuery(status,vec4f(select(-1.,waveT,status==WATER_SURFACE_HIT),0.,1.,0.),vec2f(unresolvedLo,9.));
}
fn intersectWaterSurface(ro: vec3f, rd: vec3f) -> vec4f {
  let q=queryWaterSurface(ro,rd);
  if(q.status==WATER_SURFACE_HIT){return q.hit;}
  return vec4f(-1.,0.,0.,0.);
}
fn traceOpaqueSceneEx(ro: vec3f, rd: vec3f, mode: f32) -> Hit {
  var hit: Hit; hit.t=opaqueT; hit.normal=vec3f(0.,1.,0.); return hit;
}
${createWaterSecondaryGeometryWGSL()}
@group(0) @binding(0) var<storage,read_write> results: array<vec4f>;
@compute @workgroup_size(1)
fn probeMain(@builtin(global_invocation_id) gid: vec3u) {
  let id=gid.x;
  if(id>=${expected.length}u){return;}
  waterSurface[4]=100.; waterSurface[6]=1.333;
  waveT=3.; unresolvedLo=3.; queryCalls=0u; splitQuery=false;
  var inWater=false; var mode=0u;
  let ro=vec3f(0.); var rd=vec3f(0.,1.,0.);
  switch id { ${controls.join('\n')} default: {return;} }
  var leaf: WaterSecondaryLeaf;
  if(mode==1u){leaf=waterSecondaryResolveChild(ro,rd,inWater,7.,0.5);}
  else {leaf=traceWaterSecondaryGeometry(ro,rd,inWater).leaves[select(0u,1u,mode==2u)];}
  var expectedWeight=select(1.,0.5,mode==1u);
  if(splitQuery && mode!=1u){
    let f=(1.333-1.)/(1.333+1.);
    expectedWeight=select(f*f,1.-f*f,mode==2u);
  }
  results[id]=vec4f(f32(leaf.status),leaf.waterPath,leaf.hit.t,select(0.,1.,abs(leaf.weight-expectedWeight)<1e-6));
}
`;
mkdirSync(dirname(prefix), { recursive: true });
writeFileSync(prefix + '.wgsl', source, { flag: 'wx' });
writeFileSync(prefix + '.bin', new Uint8Array(new Float32Array(expected.flat()).buffer), { flag: 'wx' });
console.log(JSON.stringify({ prefix, cases: expected.length, scope: 'real parent/child consumers, injected query results; not scene/FPS' }));
