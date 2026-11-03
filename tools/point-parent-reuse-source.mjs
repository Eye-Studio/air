import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { specializeSinglePointReliefSource } from '../shaders/webgpu/single-point-relief-source.mjs';
import { fuseSinglePointTraceSample } from '../shaders/webgpu/point-sample-fusion.mjs';
import { elideOpaquePointParent } from './candidates/point-parent-elision.mjs';
import { reusePointParent } from './candidates/point-parent-reuse.mjs';

/** Paired current production versus same-query parent reuse; no host integration. */
export async function buildPointParentReuseProbe({ costArm = null } = {}) {
  if (![null, 'original', 'candidate'].includes(costArm)) throw TypeError('Unknown cost arm');
  const { ray, builder } = await loadRayTransport('specular');
  const range = builder.functionRange;
  const original = elideOpaquePointParent(fuseSinglePointTraceSample(
    specializeSinglePointReliefSource(ray.createGlobalReliefWGSL(), range), range), range);
  const changed = reusePointParent(original, range);
  const countParents = source => {
    const r = range(source, 'globalReliefSampleHeight');
    return source.slice(0, r.start) + r.text.replace('{', '{\n  parentCalls++;') + source.slice(r.end);
  };
  const baseline = countParents(original);
  const candidate = countParents(changed);
  const names = [...candidate.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  const mapping = new Map(names.map(n => [n, 'candidate_' + n]));
  const functions = names.map(name => range(candidate, name).text).join('\n');
  const cloned = functions.replace(/\b[A-Za-z_]\w*\b/g, word => mapping.get(word) ?? word);
  const intersections = ray.createRayIntersectionsWGSL();
  const shell = intersections.slice(intersections.indexOf('fn intersectGravityBodyShellRange('), intersections.indexOf('// Multipatch atlas'));
  if (!shell.startsWith('fn intersectGravityBodyShellRange(')) throw Error('Shell range policy drift');
  if (costArm) return `
@group(0) @binding(2) var<uniform> camera: vec4f;
fn uGravityBodyRadius()->f32{return 6371000.0;}
fn uCameraHeight()->f32{return camera.w;}
fn uCamPos()->vec3f{return vec3f(0.0);}
fn uBodyCenter()->vec3f{return camera.xyz;}
${shell}
${costArm === 'original' ? original : changed}
struct ProbeRay { origin:vec4f, direction:vec4f }
@group(0) @binding(0) var<storage,read> rays:array<ProbeRay>;
@group(0) @binding(1) var<storage,read_write> results:array<vec2u>;
@compute @workgroup_size(32)
fn cost(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&rays)){return;}
  var total=0.0;
  for(var repeat=0u;repeat<32u;repeat++){
    let ray=rays[(gid.x+repeat)%arrayLength(&rays)];
    total+=intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,ray.origin.w,ray.direction.w);
  }
  results[gid.x]=vec2u(bitcast<u32>(total),gid.x ^ 0x50524331u);
}
`;
  return `
@group(0) @binding(2) var<uniform> camera: vec4f;
fn uGravityBodyRadius()->f32{return 6371000.0;}
fn uCameraHeight()->f32{return camera.w;}
fn uCamPos()->vec3f{return vec3f(0.0);}
fn uBodyCenter()->vec3f{return camera.xyz;}
var<private> parentCalls:u32;
${shell}
${baseline}
${cloned}
struct ProbeRay { origin:vec4f, direction:vec4f }
struct ProbeResult { roots:vec4u, fields:vec4u, coverage:vec4u, trace0:vec4u, trace1:vec4u, completion:vec4u }
@group(0) @binding(0) var<storage,read> rays:array<ProbeRay>;
@group(0) @binding(1) var<storage,read_write> results:array<ProbeResult>;
@compute @workgroup_size(32)
fn probe(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&rays)){return;}
  let ray=rays[gid.x]; parentCalls=0u;
  let a=intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,ray.origin.w,ray.direction.w);
  let ac=parentCalls; parentCalls=0u;
  let b=candidate_intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,ray.origin.w,ray.direction.w);
  let bc=parentCalls; parentCalls=0u;
  let f=globalReliefField(ray.origin.xyz); let fc=parentCalls; parentCalls=0u;
  let g=candidate_globalReliefField(ray.origin.xyz); let gc=parentCalls; parentCalls=0u;
  let up=globalReliefDirection(ray.origin.xyz);
  let tangent=length(cross(up,ray.direction.xyz));
  let t0=globalReliefTraceSample(ray.origin.xyz,ray.direction.xyz,tangent); let tc0=parentCalls; parentCalls=0u;
  let t1=candidate_globalReliefTraceSample(ray.origin.xyz,ray.direction.xyz,tangent); let tc1=parentCalls;
  results[gid.x].roots=vec4u(bitcast<u32>(a),bitcast<u32>(b),ac,bc);
  results[gid.x].fields=vec4u(bitcast<u32>(f),bitcast<u32>(g),fc,gc);
  results[gid.x].coverage=vec4u(bitcast<u32>(globalReliefPointSample(ray.origin.xyz).y),0x50525531u,gid.x,1u);
  results[gid.x].trace0=bitcast<vec4u>(t0);
  results[gid.x].trace1=bitcast<vec4u>(t1);
  results[gid.x].completion=vec4u(tc0,tc1,0x54524331u,gid.x);
}
`;
}
