import {createSolarUpperGridQueryWGSL} from '../../shaders/webgpu/solar-upper-grid-query.mjs';

/** QA-only: original atmosphere's actual body-shadow call, not a box oracle. */
export function buildSolarUpperCanonicalProbe(source,selector,{count}={}){
  if(typeof source!=='string'||!Number.isSafeInteger(count)||count<1||count>4096
    ||typeof selector?.functionRange!=='function'||typeof selector?.selectStageModuleSource!=='function')
    throw TypeError('Canonical atmosphere source and bounded query count required');
  if(/@group\s*\(\s*[23]\s*\)/.test(source)||source.includes('qaSolarCanonical'))throw Error('Unused QA groups required');
  const optical=selector.functionRange(source,'opticalDepthToSun').text;
  const call=`  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
`;
  if(optical.split(call).length!==2)throw Error('Canonical optical shadow call drift');
  const entry=`
struct QaSolarQuery {position:vec4f,result:vec4u,}
@group(3) @binding(0) var<storage,read_write> qaSolarQueries:array<QaSolarQuery>;
@compute @workgroup_size(64) fn qaSolarCanonical(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=${count}u){return;}
 let pos=qaSolarQueries[gid.x].position.xyz;
 let sunDir=normalize(u.sunDirIntensity.xyz);
${call}
 let clear=solarUpperDefinitelyClear(pos);
 qaSolarQueries[gid.x].result=vec4u(select(0u,1u,clear),bitcast<u32>(blocked),gid.x,0x534f4c52u);
}
`;
  return selector.selectStageModuleSource(source+createSolarUpperGridQueryWGSL({group:2})+entry,'qaSolarCanonical');
}
