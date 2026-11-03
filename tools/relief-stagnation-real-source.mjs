import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildRealReliefStagnationSource() {
  const { ray, builder } = await loadRayTransport('specular');
  const relief = ray.createGlobalReliefWGSL();
  const root = builder.functionRange(relief, 'intersectGlobalReliefDistance');
  const sample = builder.functionRange(relief, 'globalReliefTraceSample');
  const anchor = '    var tNext = min(t + stepT, tExit);';
  if (root.text.split(anchor).length !== 2 || root.text.includes('tNext == t')) throw Error('Unexpected root policy');
  const candidate = root.text.replace('fn intersectGlobalReliefDistance(', 'fn candidateReliefDistance(')
    .replace(anchor, anchor + '\n    if (!retryConservative && tNext == t) { return miss; }');
  const sampled = sample.text.replace('{', '{\n  fieldCalls++;');
  const instrumented = relief.slice(0, sample.start) + sampled + relief.slice(sample.end);
  const intersections = ray.createRayIntersectionsWGSL();
  const shell = intersections.slice(intersections.indexOf('fn intersectGravityBodyShellRange('), intersections.indexOf('// Multipatch atlas'));
  if (!shell.startsWith('fn intersectGravityBodyShellRange(')) throw Error('Shell range policy drift');
  return `
@group(0) @binding(2) var<uniform> camera: vec4f;
fn uGravityBodyRadius()->f32{return 6371000.0;}
fn uCameraHeight()->f32{return camera.w;}
fn uCamPos()->vec3f{return vec3f(0.0);}
fn uBodyCenter()->vec3f{return camera.xyz;}
var<private> fieldCalls:u32;
${shell}
${instrumented}
${candidate}
struct ProbeRay { origin:vec4f, direction:vec4f }
@group(0) @binding(0) var<storage,read> rays:array<ProbeRay>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(32)
fn probe(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&rays)){return;}
  let ray=rays[gid.x];fieldCalls=0u;
  let original=intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,ray.origin.w,ray.direction.w);
  let originalCalls=fieldCalls;fieldCalls=0u;
  let candidate=candidateReliefDistance(ray.origin.xyz,ray.direction.xyz,ray.origin.w,ray.direction.w);
  results[gid.x]=vec4f(original,candidate,f32(originalCalls),f32(fieldCalls));
}`;
}
