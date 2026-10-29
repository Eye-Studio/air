import { writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildSkyBodyReuseFixture({ omitClip = false } = {}) {
  const { ray } = await loadRayTransport('direct');
  const current = ray.createRaySkyWGSL();
  const anchor = 'integrateAtmosphereSegment(rd, bodyBlockRay, false)';
  if (current.split(anchor).length !== 2) throw Error('Sky body reuse policy changed');
  const reference = current.replace(anchor, 'integrateAtmosphere(rd, -1.0)')
    .replaceAll('getSkyColorInternal', 'getSkyColorInternalReference')
    .replaceAll('getPrimarySkyColor', 'getPrimarySkyColorReference')
    .replaceAll('getDiffuseSkyColor', 'getDiffuseSkyColorReference')
    .replaceAll('atmosphereVolumeToSurface', 'atmosphereVolumeToSurfaceReference')
    .replace('fn getSkyColor(', 'fn getSkyColorReference(');
  const common = `
struct Frame {
  atmosphereParams: vec4f, atmosphereColor: vec4f, sunDirIntensity: vec4f,
  camera: vec4f, body: vec4f, rangeRoot: vec4f, direction: vec4f,
}
@group(0) @binding(0) var<uniform> u: Frame;
@group(0) @binding(1) var<storage, read_write> calls: array<atomic<u32>>;
@group(0) @binding(2) var<storage, read_write> result: array<vec4f>;
var<private> side: u32;
const SURFACE_RAY_BIAS = 0.01;
const BODY_ATMOSPHERE_THICKNESS = 100000.0;
const BODY_ATMOSPHERE_SCALE_HEIGHT = 8500.0;
fn uCamPos() -> vec3f { return u.camera.xyz; }
fn uBodyCenter() -> vec3f { return u.body.xyz; }
fn uGravityBodyRadius() -> f32 { return u.body.w; }
fn heightAboveGravityBody(p: vec3f) -> f32 { return length(p-uBodyCenter())-uGravityBodyRadius(); }
fn intersectGravityBody(ro: vec3f, rd: vec3f) -> f32 {
  // Solar visibility is a controlled external input in both production policies.
  if (all(rd == normalize(u.sunDirIntensity.xyz))) {
    return select(-1.0, 1.0, u.rangeRoot.w > 0.5);
  }
  atomicAdd(&calls[side], 1u); return u.rangeRoot.z;
}
fn intersectGravityBodyShellRange(ro: vec3f, rd: vec3f, radius: f32) -> vec2f { return u.rangeRoot.xy; }
fn gravityBodyOccluded(ro: vec3f, rd: vec3f) -> bool { return u.rangeRoot.w > 0.5; }
fn solarIrradiance(v: f32) -> f32 { return v; }
fn sunVisibilityFromCamera(rd: vec3f) -> f32 { return 1.0; }
fn sunVisibilityFromScene(rd: vec3f) -> f32 { return 1.0; }
fn getStarField(rd: vec3f) -> vec3f { return vec3f(0.02,0.03,0.04); }
fn rotateY(rd: vec3f, angle: f32) -> vec3f { return rd; }
fn uSkyRotation() -> f32 { return 0.0; }
fn uAperture() -> f32 { return 0.4; }
fn uGlowStrength() -> f32 { return 0.2; }
fn sunInCameraFrame(rd: vec3f) -> f32 { return 1.0; }
fn orbitalRingSkyGlow(rd: vec3f, p: vec3f) -> vec3f { return vec3f(0.001); }
fn integrateClouds(rd: vec3f, distance: f32) -> vec4f { return vec4f(0.0); }
`;
  const source = common + ray.createRayAtmosphereWGSL()
    + (omitClip ? current.replace(anchor, 'integrateAtmosphereSegment(rd, -1.0, false)') : current)
    + reference + `
@compute @workgroup_size(1) fn checkMain() {
  let rd = normalize(u.direction.xyz);
  side=0u; result[0]=vec4f(getPrimarySkyColor(rd),1.0);
  side=1u; result[1]=vec4f(getPrimarySkyColorReference(rd),1.0);
}
`;
  const cases = [];
  for (const height of [0.1, 348, 200000]) {
    for (const root of [-1, 0, 0.001, 200, 50000, 200000]) {
      for (const blocked of [0, 1]) {
        const start = height > 100000 ? 100000 : 0;
        const end = height > 100000 ? 200000 : 100000;
        cases.push({ name: `${height}/${root}/${blocked}`, expectedCalls: [1, 2],
          frame: [1,.00465,1,1, 1,0,0,0, 0,1,0,36,
            0,6371000+height,0,0, 0,0,0,6371000,
            start,end,root,blocked, .3,.8,.5,0] });
      }
    }
  }
  for (const [name, enabled, start, end] of [['disabled',0,0,100000],['empty',1,0,-1]]) {
    cases.push({ name, expectedCalls:[1,1], frame:[1,.00465,enabled,1, 1,0,0,0,
      0,1,0,36, 0,6371348,0,0, 0,0,0,6371000, start,end,-1,0, .3,.8,.5,0] });
  }
  return { source, cases };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--stage')) {
    mkdirSync('dist/tests', { recursive:true });
    for (const omitClip of [false,true]) writeFileSync(`dist/tests/sky-body-reuse${omitClip?'-omit':''}.json`,
      JSON.stringify(await buildSkyBodyReuseFixture({ omitClip })));
    copyFileSync('tests/sky-body-reuse-gpu.html','dist/tests/sky-body-reuse-gpu.html');
    console.log('Staged sky-body reuse numeric QA into existing dist; no server started.');
  } else console.log(JSON.stringify(await buildSkyBodyReuseFixture()));
}
