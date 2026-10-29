import { loadOpticalDepthTransport as loadRayTransport } from '../tests/helpers/optical-depth-transport.mjs';

export async function buildOpticalDepthAdmissionFixture() {
  const { ray, builder } = await loadRayTransport('direct');
  const fn = (source, name) => builder.functionRange(source, name).text;
  const canonical = ray.createRayAtmosphereWGSL();
  const transformed = ray.createAtmosphereOpticalDepthConsumerWGSL(canonical);
  const intersections = ray.createRayIntersectionsWGSL({ worldGeometry: true });
  const support = `
struct ProbeQuery { position: vec4f, sun: vec4f, frame: vec4f, }
@group(0) @binding(0) var<storage, read> queries: array<ProbeQuery>;
@group(0) @binding(1) var<storage, read_write> results: array<vec4f>;
var<private> probeIndex: u32;
var<private> probeBodyCalls: u32;
var<private> probeTableCalls: u32;
const SURFACE_RAY_BIAS: f32 = 2.0;
fn uCamPos() -> vec3f { return vec3f(0.0); }
fn uBodyCenter() -> vec3f { return vec3f(0.0, -(queries[probeIndex].frame.y + queries[probeIndex].frame.x), 0.0); }
fn uCameraHeight() -> f32 { return queries[probeIndex].frame.x; }
fn uGravityBodyRadius() -> f32 { return queries[probeIndex].frame.y; }
fn gravityBodyOccluded(ro: vec3f, rd: vec3f) -> bool {
  probeBodyCalls = probeBodyCalls + 1u;
  return queries[probeIndex].position.w > 0.5;
}
` + fn(intersections, 'heightAboveGravityBody') + '\n'
    + fn(intersections, 'intersectGravityBodyShellRange') + '\n';
  // Keep the real transform and canonical integrator; only external geometry is controlled.
  const cached = transformed.slice(0, transformed.indexOf('fn integrateAtmosphereSegment'))
    .replace('fn odLutSample(uv: vec2f) -> f32 {',
      'fn odLutSample(uv: vec2f) -> f32 {\n  probeTableCalls = probeTableCalls + 1u;');
  const reference = fn(canonical, 'opticalDepthToSun').replace('fn opticalDepthToSun(', 'fn probeReference(');
  const consumer = support + cached + '\n' + reference + `
@compute @workgroup_size(64) fn admissionMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&queries)) { return; }
  probeIndex = gid.x;
  let q = queries[gid.x];
  let sun = normalize(q.sun.xyz);
  let radius = q.frame.y + q.frame.z;
  probeBodyCalls = 0u;
  probeTableCalls = 0u;
  let cachedDepth = opticalDepthToSun(q.position.xyz, sun, radius, q.frame.w);
  let cachedCalls = probeBodyCalls;
  let tableCalls = probeTableCalls;
  probeBodyCalls = 0u;
  let referenceDepth = probeReference(q.position.xyz, sun, radius, q.frame.w);
  results[gid.x * 2u] = vec4f(cachedDepth, referenceDepth, 0.0, 0.0);
  results[gid.x * 2u + 1u] = vec4f(f32(cachedCalls), f32(probeBodyCalls), f32(tableCalls), 0.0);
}
`;
  const queries = [];
  for (const cameraHeight of [0, 1000, 200000]) {
    for (const h of [0, .01, 10, 1000, 20000, 90000]) {
      for (const mu of [.001, .1, .5, 1]) {
        queries.push({ name: `h${h}-mu${mu}-cam${cameraHeight}`, values:
          [0, h-cameraHeight, 0, 0, Math.sqrt(1-mu*mu), mu, 0, 0, cameraHeight, 6371000, 100000, 8500], lookup: true });
      }
    }
  }
  for (const [name, h, mu, blocked, lookup] of [
    ['terrain-blocked', 10, 1, 1, false], ['body-blocked', 20000, -.5, 1, false],
    ['below-shell', -2, .5, 0, false], ['above-shell', 100100, .5, 0, false],
    ['below-ideal-horizon-unblocked', 1000, -.5, 0, false],
  ]) queries.push({ name, values: [0,h-1000,0,blocked,Math.sqrt(1-mu*mu),mu,0,0,1000,6371000,100000,8500], lookup });
  return { producer: ray.createAtmosphereOpticalDepthProducerWGSL(), consumer, queries,
    modes: ['valid','absent','radius','thickness','scaleHeight','samples','version','magic','width','height'],
    transmissionBudget: .002, extinction: [10.802e-6,18.558e-6,38.1e-6,76.2e-6],
    scope: 'Actual canonical optical-depth, stable shell/height and transformed consumer. Geometry responses controlled. NOT real terrain visibility, scene image, RHI ownership, compile-time or FPS acceptance.' };
}
