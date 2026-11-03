import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { specializeSinglePointReliefSource } from '../shaders/webgpu/single-point-relief-source.mjs';
import { fuseSinglePointTraceSample } from '../shaders/webgpu/point-sample-fusion.mjs';
import { elideOpaquePointParent } from './candidates/point-parent-elision.mjs';
import { applyLocalMonotoneRoot } from './candidates/local-monotone-root.mjs';
import { createLocalMonotoneRefinementWGSL } from './candidates/local-monotone-refinement.mjs';

export async function buildLocalMonotoneRootProbe({ costArm = null } = {}) {
  if (![null, 'original', 'candidate'].includes(costArm)) throw TypeError('Unknown cost arm');
  const { ray, builder } = await loadRayTransport('specular'), range = builder.functionRange;
  const original = elideOpaquePointParent(fuseSinglePointTraceSample(
    specializeSinglePointReliefSource(ray.createGlobalReliefWGSL(), range), range), range);
  const candidate = applyLocalMonotoneRoot(original, range, createLocalMonotoneRefinementWGSL());
  const intersections = ray.createRayIntersectionsWGSL();
  const shell = range(intersections, 'intersectGravityBodyShellRange').text;
  const prefix = `
@group(0) @binding(2) var<uniform> camera: vec4f;
fn uGravityBodyRadius()->f32{return 6371000.0;}
fn uCameraHeight()->f32{return camera.w;}
fn uCamPos()->vec3f{return vec3f(0.0);}
fn uBodyCenter()->vec3f{return camera.xyz;}
${shell}
struct ProbeRay { origin:vec4f, direction:vec4f }
@group(0) @binding(0) var<storage,read> rays:array<ProbeRay>;
`;
  if (costArm) return prefix + (costArm === 'original' ? original : candidate) + `
@group(0) @binding(1) var<storage,read_write> results:array<vec2u>;
@compute @workgroup_size(32) fn cost(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&rays)){return;}
  var total=0.0;
  for(var repeat=0u;repeat<32u;repeat++){
    let ray=rays[(gid.x+repeat)%arrayLength(&rays)];
    total+=intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,ray.origin.w,ray.direction.w);
  }
  results[gid.x]=vec2u(bitcast<u32>(total),gid.x ^ 0x50524331u);
}
`;
  const instrument = source => {
    for (const name of ['globalReliefField', 'pointFusionField', 'localMonotoneField']) {
      if (!source.includes('fn ' + name + '(')) continue;
      const r = range(source, name);
      source = source.slice(0, r.start) + r.text.replace('{', '{\n  fieldCalls++;') + source.slice(r.end);
    }
    if (source.includes('fn localMonotoneRefine(')) {
      const r = range(source, 'localMonotoneRefine');
      const text = r.text.replace('{', '{\n  rootAttempts++;');
      source = source.slice(0, r.start) + text + source.slice(r.end);
      const root = range(source, 'intersectGlobalReliefDistance');
      const caller = 'if (localRoot.x > t && localRoot.x <= localRootEnd) { return localRoot.x; }';
      if (root.text.split(caller).length !== 2) throw Error('Refinement caller acceptance anchor drift');
      source = source.slice(0, root.start) + root.text.replace(caller,
        'if (localRoot.x > t && localRoot.x <= localRootEnd) { rootAccepts++; return localRoot.x; }') + source.slice(root.end);
    }
    return source;
  };
  const names = [...candidate.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  const mapping = new Map(names.map(name => [name, 'candidate_' + name]));
  const counted = instrument(candidate);
  const cloned = names.map(name => range(counted, name).text).join('\n')
    .replace(/\b[A-Za-z_]\w*\b/g, word => mapping.get(word) ?? word);
  return prefix + `
var<private> fieldCalls:u32;
var<private> rootAttempts:u32;
var<private> rootAccepts:u32;
${instrument(original)}
${cloned}
struct ProbeResult { roots:vec4u, values:vec4f, completion:vec4u }
@group(0) @binding(1) var<storage,read_write> results:array<ProbeResult>;
@compute @workgroup_size(32) fn probe(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&rays)){return;}
  let ray=rays[gid.x]; fieldCalls=0u;rootAttempts=0u;rootAccepts=0u;
  let a=intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,ray.origin.w,ray.direction.w);
  let ac=fieldCalls;fieldCalls=0u;
  let b=candidate_intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,ray.origin.w,ray.direction.w);
  let bc=fieldCalls;
  var fa=0.0;var fb=0.0;var delta=0.0;
  if(a>=0.0){fa=globalReliefField(ray.origin.xyz+ray.direction.xyz*a);}
  if(b>=0.0){fb=globalReliefField(ray.origin.xyz+ray.direction.xyz*b);}
  if(a>=0.0 && b>=0.0){delta=abs(a-b);}
  results[gid.x].roots=vec4u(bitcast<u32>(a),bitcast<u32>(b),ac,bc);
  results[gid.x].values=vec4f(fa,fb,delta,globalReliefPointSample(ray.origin.xyz).y);
  results[gid.x].completion=vec4u(rootAttempts,rootAccepts,0x4d4f4e31u,gid.x);
}
`;
}
