import { maskWgslComments } from './wgsl-reachable-functions.mjs';
import {extractUniqueStruct} from '../water/wgsl-function-source.mjs';
import {createWorldBackgroundSource} from './world-background-source.mjs';

/** Canonical Hit96 + ranges/outcome/radiance/destination. Not a complete transport ABI. */
export const WORLD_RAY_ENDPOINT_BYTES = 176;
export const WORLD_RAY_GPU_REQUEST_BYTES = 48;
export const WORLD_RAY_GPU_REQUEST_WGSL = 'struct WorldEndpointGpuRequest { originRange:vec4f, directionRange:vec4f, stamp:vec4u }';

export const WORLD_RAY_ENDPOINT_WGSL = `struct WorldRayEndpoint {
  originRange: vec4f,
  directionRange: vec4f,
  hit: Hit,
  outcome: vec4u,
  radiance: vec4f,
  destination: vec4u,
};
@group(1) @binding(0) var<storage, read_write> endpoints: array<WorldRayEndpoint>;
`;

const CANONICAL_HIT_FIELDS = [
  't: f32', 'normal: vec3f', 'color: vec3f', 'reflectivity: f32', 'roughness: f32',
  'emission: f32', 'isGravityBody: f32', 'isCharacter: f32', 'isRing: f32', 'isWater: f32',
  'uv: vec2f', 'sphereId: f32', 'surfaceId: u32',
];

const OPAQUE_STAGE_IDS = ['base', 'headlamp', 'line', 'sun', 'finish'];

const GEOMETRY_WGSL = `
// Scene-relative distances/positions use the canonical traceScene units and policy.
// Opaque classification only: no shading, sky fabrication, optics, or origin epsilon moves.
fn worldEndpointFinite(v: vec4f) -> bool {
  return all((bitcast<vec4u>(v) & vec4u(0x7f800000u)) != vec4u(0x7f800000u));
}

@compute @workgroup_size(64)
fn worldEndpointTraceMain(@builtin(global_invocation_id) gid: vec3u) {
  let index = gid.x;
  if (index >= arrayLength(&endpoints)) { return; }
  let originRange = endpoints[index].originRange;
  let directionRange = endpoints[index].directionRange;
  endpoints[index].hit = makeHit();
  endpoints[index].outcome = vec4u(6u, 0u, 0u, 0u);
  endpoints[index].radiance = vec4f(0.0);
  if (!worldEndpointFinite(originRange) || !worldEndpointFinite(directionRange)) { return; }
  if (originRange.w != 0.0 || directionRange.w <= 0.0) { return; }
  if (abs(length(directionRange.xyz) - 1.0) > 1.0e-5) { return; }
  let origin = originRange.xyz;
  let dir = directionRange.xyz;
  let maxDistance = directionRange.w;
  let fullBvh = u.labMaterialParams.z < -0.5;
  // Never silently substitute the shadow capsule for absent raster geometry.
  if (u.characterShadow.w > 0.0 && !fullBvh && characterTriCount() <= 0) {
    endpoints[index].outcome = vec4u(3u, 2u, 0u, 0u);
    return;
  }
  let hit = traceScene(origin, dir);
  if (!worldEndpointFinite(vec4f(hit.normal, hit.t)) || !worldEndpointFinite(vec4f(hit.color, hit.emission))) { return; }
  let accepted = hit.t >= 0.0 && hit.t <= maxDistance;
  if (fullBvh) {
    let blocker = characterShadowHitDistance(origin, dir, maxDistance);
    if (blocker >= 0.0 && blocker <= maxDistance && (!accepted || blocker < hit.t)) {
      // Exact blocker distance only: no invented surface normal or radiance.
      var distanceOnly = makeHit();
      distanceOnly.t = blocker;
      endpoints[index].hit = distanceOnly;
      endpoints[index].outcome = vec4u(3u, 2u, 0u, 0u);
      return;
    }
  }
  if (!accepted) {
    endpoints[index].outcome = vec4u(2u, 0u, 0u, 0u);
    return;
  }
  // Dielectric/transparent surfaces stay unsupported; never silently shade as opaque.
  let flags = u32(hit.isGravityBody) | (u32(hit.isCharacter) << 1u)
    | (u32(hit.isRing) << 2u) | (u32(hit.isWater) << 3u);
  if (hit.reflectivity >= 1.5 || hit.isRing > 0.5 || hit.isWater > 0.5) {
    endpoints[index].hit = hit;
    endpoints[index].outcome = vec4u(3u, flags, hit.surfaceId, bitcast<u32>(hit.sphereId));
    return;
  }
  endpoints[index].hit = hit;
  endpoints[index].outcome = vec4u(1u, flags, hit.surfaceId, bitcast<u32>(hit.sphereId));
}
`;

function functionRange(source, name) {
  const masked = maskWgslComments(source);
  const matches = [...masked.matchAll(new RegExp(`\\bfn ${name}\\s*\\(`, 'g'))];
  if (matches.length !== 1) throw new Error(`world ray endpoint: expected one ${name}`);
  const start = matches[0].index;
  const open = masked.indexOf('{', start);
  if (open < 0) throw new Error(`world ray endpoint: missing ${name} body`);
  let depth = 1;
  let end = open + 1;
  for (; end < masked.length && depth; end++) {
    if (masked[end] === '{') depth++;
    if (masked[end] === '}') depth--;
  }
  if (depth) throw new Error(`world ray endpoint: unclosed ${name}`);
  return { start, end, text: source.slice(start, end) };
}

function eraseAttributed(source, name, attributes) {
  const masked = maskWgslComments(source);
  const pattern = new RegExp(`${attributes}\\s*fn\\s+${name}\\s*\\(`, 'g');
  const matches = [...masked.matchAll(pattern)];
  if (matches.length !== 1) throw new Error(`world ray endpoint: expected canonical ${name} entry`);
  const start = matches[0].index;
  let end = masked.indexOf('{', start);
  if (end < 0) throw new Error(`world ray endpoint: missing ${name} body`);
  let depth = 1;
  while (++end < masked.length && depth) {
    if (masked[end] === '{') depth++;
    if (masked[end] === '}') depth--;
  }
  if (depth) throw new Error(`world ray endpoint: unterminated ${name}`);
  return source.slice(0, start) + source.slice(start, end).replace(/[^\r\n]/g, ' ') + source.slice(end);
}

function eraseGroup1Resources(source) {
  const masked = maskWgslComments(source);
  const pattern = /@group\(1\)\s*@binding\(\d+\)\s*var(?:\s*<[^;{}]+>)?\s+[A-Za-z_]\w*\s*:[^;]+;/g;
  const matches = [...masked.matchAll(pattern)];
  if (!matches.length) throw new Error('world ray endpoint: expected group(1) primary resources');
  let result = source;
  for (const match of matches.reverse()) {
    const start = match.index;
    const end = start + match[0].length;
    result = result.slice(0, start) + result.slice(start, end).replace(/[^\r\n]/g, ' ') + result.slice(end);
  }
  if (/@group\(1\)/.test(maskWgslComments(result))) {
    throw new Error('world ray endpoint: residual group(1) resources');
  }
  return result;
}

function requireWaterDisabled(source, label) {
  if (typeof source !== 'string' || !source.trim()) {
    throw new TypeError(`world ray endpoint: ${label} must be a nonempty string`);
  }
  if (!/\bfn waterEnabled\(\) -> bool \{ return false; \}/.test(maskWgslComments(source))) {
    throw new Error(`world ray endpoint: expected surfaceWater:false ${label}`);
  }
}

function requireCanonicalHit(source) {
  const match = maskWgslComments(source).match(/\bstruct\s+Hit\s*\{([^}]*)\}/);
  if (!match) throw new Error('world ray endpoint: missing canonical Hit');
  const fields = match[1].split(',').map(field=>field.replace(/\s/g,'')).filter(Boolean);
  if (fields.join('|') !== CANONICAL_HIT_FIELDS.map(field=>field.replace(/\s/g,'')).join('|')) {
    throw new Error('world ray endpoint: requires canonical Hit96');
  }
}

function stripLegacyEntries(source, computeName, computeAttrs) {
  let next = eraseAttributed(source, computeName, computeAttrs);
  next = eraseAttributed(next, 'vsMain', '@vertex');
  next = eraseGroup1Resources(next);
  if (/@(compute|vertex|fragment)\b/.test(maskWgslComments(next))) {
    throw new Error('world ray endpoint: unexpected entrypoint seam');
  }
  return next;
}

function opaqueEntrySource(id, componentSource) {
  const entry = `worldEndpointShade${id[0].toUpperCase()}${id.slice(1)}`;
  const call = `lightingShade${id[0].toUpperCase()}${id.slice(1)}`;
  const inactive = {
    headlamp: '!(u.playerLightPosIntensity.w > 0.001)',
    line: '!(lineLightCount() > 0)',
    sun: '!(u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001)',
  };
  const args = 'origin, dir, hit, 1.0, 1.0';
  const colorExpr = id === 'base'
    ? `${call}(${args})`
    : `${call}(endpoints[index].radiance.xyz, ${args})`;
  const emissionGate = id === 'base' ? '' : '\n  if (hit.emission > 0.001) { return; }';
  const earlyInactive = inactive[id] ? `  if (${inactive[id]}) { return; }\n` : '';
  return `${WORLD_RAY_ENDPOINT_WGSL}
${componentSource}

fn worldEndpointRadianceValid(color: vec3f) -> bool {
  return worldEndpointFinite(vec4f(color, 0.0)) && all(color >= vec3f(0.0));
}

fn worldEndpointFinite(v: vec4f) -> bool {
  return all((bitcast<vec4u>(v) & vec4u(0x7f800000u)) != vec4u(0x7f800000u));
}

@compute @workgroup_size(64)
fn ${entry}(@builtin(global_invocation_id) gid: vec3u) {
${earlyInactive}  let index = gid.x;
  if (index >= arrayLength(&endpoints)) { return; }
  if (endpoints[index].outcome.x != 1u) { return; }
  let origin = endpoints[index].originRange.xyz;
  let dir = endpoints[index].directionRange.xyz;
  let hit = endpoints[index].hit;${emissionGate}
  let color = ${colorExpr};
  if (!worldEndpointRadianceValid(color)) {
    endpoints[index].outcome = vec4u(6u, 0u, 0u, 0u);
    endpoints[index].radiance = vec4f(0.0);
    return;
  }
  endpoints[index].radiance = vec4f(color, 0.0);
}
`;
}

/**
 * Bounded common world-ray geometry + direct opaque radiance stages.
 * Caller supplies water-disabled trace/direct sources and selectStageModuleSource.
 * Not sky/environment, recursive reflection, camera optics, or water activation.
 */
export function buildWorldRayEndpointStages({ traceSource, directSource, select, splitLighting,background=false } = {}) {
  if(typeof background!=='boolean')throw TypeError('world endpoint background capability');
  if (typeof select !== 'function') {
    throw new TypeError('world ray endpoint: selectStageModuleSource required');
  }
  if (typeof splitLighting !== 'function') throw TypeError('world ray endpoint: canonical lighting splitter required');
  requireWaterDisabled(traceSource, 'trace source');
  requireWaterDisabled(directSource, 'direct source');
  requireCanonicalHit(traceSource);
  requireCanonicalHit(directSource);
  for (const name of ['traceScene', 'characterShadowHitDistance', 'characterTriCount', 'makeHit']) {
    if (!new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(maskWgslComments(traceSource))) {
      throw new Error(`world ray endpoint: missing canonical ${name}`);
    }
  }
  if (!/\bfn\s+shadeInternal\s*\(/.test(maskWgslComments(directSource))) {
    throw new Error('world ray endpoint: missing canonical shadeInternal');
  }

  const geometryBase = stripLegacyEntries(
    traceSource, 'traceMain', '@compute\\s+@workgroup_size\\(8,\\s*8\\)');
  const missSeam='  if (!accepted) {\n';
  if(background&&GEOMETRY_WGSL.split(missSeam).length!==2)throw Error('world endpoint changed miss classification seam');
  const geometryCode=background?GEOMETRY_WGSL.replace(missSeam,
    '  if (!accepted) {\n    endpoints[index].hit = hit; // Retain far geometry: finite-range MISS is not sky.\n'):GEOMETRY_WGSL;
  const geometrySource = select(
    geometryBase + '\n' + WORLD_RAY_ENDPOINT_WGSL + geometryCode,
    'worldEndpointTraceMain',
    { pruneUnusedPrivateGlobals: true });

  // Tiny independent ingress: no scene intersection or lighting is compiled in.
  const ingressSource=extractUniqueStruct(traceSource,'Hit')+'\n'+functionRange(traceSource,'makeHit').text+'\n'+WORLD_RAY_ENDPOINT_WGSL+'\n'+WORLD_RAY_GPU_REQUEST_WGSL+`
struct WorldEndpointIngressFrame { producer:vec4u, consumer:vec4u }
@group(0) @binding(0) var<storage,read> gpuEndpointRequests:array<WorldEndpointGpuRequest>;
@group(0) @binding(1) var<uniform> endpointIngress:WorldEndpointIngressFrame;
@compute @workgroup_size(64)
fn worldEndpointIngressMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&endpoints)){return;}
  var result:WorldRayEndpoint;
  result.hit=makeHit();result.outcome=vec4u(6u,0u,0u,0u);
  result.destination=vec4u(i,endpointIngress.consumer.y,i+1u,endpointIngress.consumer.x);
  endpoints[i]=result;
  if(any(endpointIngress.producer.xy==vec2u(0u))||any(endpointIngress.producer.zw!=vec2u(0u))
    ||any(endpointIngress.consumer.xy==vec2u(0u))||endpointIngress.consumer.z!=arrayLength(&endpoints)
    ||endpointIngress.consumer.w!=0u||i>=arrayLength(&gpuEndpointRequests)){return;}
  let request=gpuEndpointRequests[i];
  if(any(request.stamp!=vec4u(endpointIngress.producer.xy,i+1u,1u))){return;}
  endpoints[i].originRange=request.originRange;
  endpoints[i].directionRange=request.directionRange;
}
`;

  const parts = splitLighting(directSource, functionRange);
  const shadeBase = stripLegacyEntries(
    directSource, 'directMain', '@compute\\s+@workgroup_size\\(8,\\s*8\\)');
  const opaque = OPAQUE_STAGE_IDS.map((id) => {
    const entryPoint = `worldEndpointShade${id[0].toUpperCase()}${id.slice(1)}`;
    const source = select(
      shadeBase + '\n' + opaqueEntrySource(id, parts[id]),
      entryPoint,
      { pruneUnusedPrivateGlobals: true });
    return Object.freeze({ id, source, entryPoint });
  });

  const sky=background?(()=>{
    const source=select(shadeBase+'\n'+createWorldBackgroundSource(directSource,select)+'\n'+WORLD_RAY_ENDPOINT_WGSL+`
fn worldEndpointBackgroundCharacterClear(origin:vec3f,direction:vec3f)->bool {
  if(!(u.labMaterialParams.z < -0.5)){return true;}
  // Full shadow-BVH characters may be absent from traceScene's primary subset.
  // Admit only an exact separating-axis proof against the held ROOT box, with
  // no finite shadow-distance limit, division, ray offset, or capsule substitute.
  let countWord=-u.labMaterialParams.z;let baseWord=u.labMaterialParams.w;
  if(!(countWord>=1.0)||countWord>16777216.0||floor(countWord)!=countWord
    ||!(baseWord>=0.0)||baseWord>16777216.0||floor(baseWord)!=baseWord){return false;}
  let count=u32(countWord);let base=u32(baseWord);let length=arrayLength(&characterTris);
  if(count>base/8u||base>length){return false;}
  let root=base-count*8u;if(root>length||length-root<8u){return false;}
  let lo=vec3f(characterTris[root],characterTris[root+1u],characterTris[root+2u]);
  let hi=vec3f(characterTris[root+4u],characterTris[root+5u],characterTris[root+6u]);
  if(!all(abs(lo)<=vec3f(3.402823466e38))||!all(abs(hi)<=vec3f(3.402823466e38))
    ||any(lo>hi)||characterTris[root+3u]!=countWord){return false;}
  for(var axis=0u;axis<3u;axis++){
    if((origin[axis]<lo[axis]&&direction[axis]<=0.0)||(origin[axis]>hi[axis]&&direction[axis]>=0.0)){return true;}
  }
  return false;
}
@compute @workgroup_size(64) fn worldEndpointBackgroundMain(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&endpoints)){return;}
  // A positive hit beyond the finite endpoint limit remains unresolved, NOT sky.
  if(endpoints[i].outcome.x!=2u||endpoints[i].hit.t>=0.0){return;}
  let origin=endpoints[i].originRange.xyz;let direction=endpoints[i].directionRange.xyz;
  if(!worldEndpointBackgroundCharacterClear(origin,direction)){return;}
  let color=worldBackgroundRadiance(origin,direction);
  if(!all((bitcast<vec3u>(color)&vec3u(0x7f800000u))!=vec3u(0x7f800000u))||any(color<vec3f(0.0))){return;}
  endpoints[i].radiance=vec4f(color,1.0);endpoints[i].outcome=vec4u(7u,0u,0u,0u);
}
`,'worldEndpointBackgroundMain',{pruneUnusedPrivateGlobals:true});
    return Object.freeze({id:'background',source,entryPoint:'worldEndpointBackgroundMain'});
  })():null;
  return Object.freeze({
    ingress:Object.freeze({source:ingressSource,entryPoint:'worldEndpointIngressMain'}),
    geometry: Object.freeze({ source: geometrySource, entryPoint: 'worldEndpointTraceMain' }),
    opaque: Object.freeze(opaque),
    ...(sky?{background:sky}:{}),
  });
}
