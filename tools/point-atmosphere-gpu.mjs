import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { runNumericGpuFixture } from './indirect-energy-gpu.mjs';

export function comparePointAtmosphere(values) {
  if (values.length !== 128 || !values.every(Number.isFinite)) return false;
  let witnesses = 0, lit = 0;
  for (let i = 0; i < 8; i++) {
    const row = values.slice(i * 16, i * 16 + 16);
    for (let c = 0; c < 4; c++) {
      const tolerance = 2e-6 + Math.abs(row[c]) * 2e-5;
      if (Math.abs(row[c] - row[4 + c]) > tolerance || Math.abs(row[c] - row[12 + c]) > tolerance) return false;
    }
    if (row.slice(0, 3).some(v => v > 1e-5)) lit++;
    if (row.slice(0, 3).some((v, c) => Math.abs(v - row[8 + c]) > 1e-4)) witnesses++;
  }
  // Reject zero-only and unchanged-camera fixtures, even if their equalities pass.
  return lit >= 3 && witnesses >= 3 && values.slice(112).every(v => v === 0);
}

export async function buildPointAtmosphereGpuFixture() {
  const { ray, builder } = await loadRayTransport('glass');
  const air = ray.createRayAtmosphereWGSL({ pointDiffuseSky: true });
  const core = builder.functionRange(air, 'integrateAtmosphereSegmentAt').text;
  const bad = core.replaceAll('origin', 'uCamPos()')
    .replace('fn integrateAtmosphereSegmentAt(uCamPos(): vec3f, ', 'fn integrateAtmosphereSegmentAt(origin: vec3f, ');
  assert.notEqual(core, bad);
  const source = `
struct Frame { atmosphereParams: vec4f, atmosphereColor: vec4f, sunDirIntensity: vec4f }
@group(0) @binding(0) var<storage, read_write> results: array<vec4f>;
var<private> u: Frame;
var<private> camera: vec3f;
const SURFACE_RAY_BIAS = 2.0;
const BODY_ATMOSPHERE_THICKNESS = 100000.0;
const BODY_ATMOSPHERE_SCALE_HEIGHT = 8500.0;
fn uCamPos() -> vec3f { return camera; }
fn uBodyCenter() -> vec3f { return vec3f(0,-6371000,0); }
fn uGravityBodyRadius() -> f32 { return 6371000.0; }
// Controlled spherical geometry, not the production relief solver or altitude ABI.
fn heightAboveGravityBody(pos: vec3f) -> f32 { return length(pos-uBodyCenter())-uGravityBodyRadius(); }
fn intersectGravityBodyShellRange(ro: vec3f, rd: vec3f, radius: f32) -> vec2f {
  let p = ro-uBodyCenter(); let b = dot(p,rd); let c = dot(p,p)-radius*radius;
  let d = b*b-c; if (d < 0.0) { return vec2f(-1.0); }
  return vec2f(-b-sqrt(d), -b+sqrt(d));
}
fn intersectGravityBody(ro: vec3f, rd: vec3f) -> f32 {
  let range = intersectGravityBodyShellRange(ro,rd,uGravityBodyRadius());
  if (range.x > 0.001) { return range.x; }
  if (range.y > 0.001) { return range.y; }
  return -1.0;
}
${ray.createSolarUnitsWGSL()}
${air}
@compute @workgroup_size(1) fn checkMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= 8u) { return; }
  let heights = array<f32,4>(64.0,2048.0,30000.0,120000.0);
  let origin = vec3f(0,heights[gid.x % 4u],0);
  let rd = normalize(vec3f(0.4,1.0,0.2));
  u.atmosphereParams = vec4f(1.0,0.00465,1.0,1.0);
  u.atmosphereColor = vec4f(1,0,0,0);
  u.sunDirIntensity = vec4f(normalize(vec3f(0.5,select(1.0,-0.1,gid.x >= 4u),0.2)),36.0);
  if (gid.x == 7u) { u.atmosphereParams.z = 0.0; }
  camera = origin;
  let reference = integrateAtmosphereSegment(rd,-1.0,true);
  camera = vec3f(12000,50000,0);
  let actual = integrateAtmosphereSegmentAt(origin,rd,-1.0,true);
  let legacyShifted = integrateAtmosphereSegment(rd,-1.0,true);
  camera = vec3f(-8000,80000,5000);
  let actualShifted = integrateAtmosphereSegmentAt(origin,rd,-1.0,true);
  results[gid.x*4u] = reference;
  results[gid.x*4u+1u] = actual;
  results[gid.x*4u+2u] = legacyShifted;
  results[gid.x*4u+3u] = actualShifted;
}
`;
  return { source, mutant: source.replace(core, bad), floatCount: 128, workgroups: 8,
    compare: comparePointAtmosphere, controlName: 'camera-control',
    scope: 'Production atmosphere math with controlled spherical geometry; not full scene or FPS' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  buildPointAtmosphereGpuFixture().then(fixture => runNumericGpuFixture(...process.argv.slice(2), fixture))
    .catch(error => { console.error(error); process.exitCode = 1; });
