
@group(2) @binding(0) var<storage,read_write> secondaryComparison:array<atomic<u32>>;
@compute @workgroup_size(8,8) fn compareSecondaryMain(@builtin(global_invocation_id) gid:vec3u){
 let p=proPixelCoord(gid);let dims=textureDimensions(gbufHit0);
 if(u32(p.x)>=dims.x||u32(p.y)>=dims.y){return;}
 let hit=loadPrimaryHit(p);if(hit.t<0.0){return;}
 let uv=proScreenUv(p,dims);let ray=proCameraRay(uv,vec2f(0),0.0);
 let pos=uCamPos()+ray*hit.t;let basis=diskBasis(hit.normal);
 let pixel=vec2i(floor(uv*uResolution().y));
 for(var i=0u;i<4u;i++){
  let rd=basis*pathCosineSample(pixel,0u,i);let ro=pos+hit.normal*.045+rd*.015;
  let a=traceScene(ro,rd);let b=traceBoundedSecondarySceneHit(ro,rd,0.0);
  let same=all(bitcast<vec4u>(vec4f(a.t,a.normal))==bitcast<vec4u>(vec4f(b.t,b.normal)))
   &&all(bitcast<vec4u>(vec4f(a.color,a.reflectivity))==bitcast<vec4u>(vec4f(b.color,b.reflectivity)))
   &&all(bitcast<vec4u>(vec4f(a.roughness,a.emission,a.isGravityBody,a.isCharacter))==bitcast<vec4u>(vec4f(b.roughness,b.emission,b.isGravityBody,b.isCharacter)))
   &&all(bitcast<vec4u>(vec4f(a.isRing,a.isWater,a.uv))==bitcast<vec4u>(vec4f(b.isRing,b.isWater,b.uv)))
   &&bitcast<u32>(a.sphereId)==bitcast<u32>(b.sphereId);
  atomicAdd(&secondaryComparison[0],1u);
  if(!same){atomicAdd(&secondaryComparison[1],1u);atomicStore(&secondaryComparison[2],(u32(p.y)*dims.x+u32(p.x))*4u+i);}
  if(a.t<0.0){atomicAdd(&secondaryComparison[3],1u);}
 }
}