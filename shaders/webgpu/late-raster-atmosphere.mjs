/** Reuse canonical planetary integration, but only for late raster surfaces.
 * Input is an immutable HDR snapshot before LOCAL fog. Ordinary ray pixels
 * already own atmospheric transport and must not be processed a second time. */
export function createLateRasterAtmosphereWGSL(source,selector){
 const entry=selector.functionRange(source,'atmosphereMain');
 if(!entry?.text||source.split(entry.text).length!==2)throw Error('Unique atmosphere entry required');
 const producer=selector.functionRange(source,'integrateAtmosphereToResolvedSurface').text;
 const signature=producer.slice(0,producer.indexOf('{'));
 const result=signature.match(/->\s*(AtmosphereTransport|vec4f|vec4\s*<\s*f32\s*>)\s*$/)?.[1];
 if(!result)throw Error('Unsupported late raster atmosphere return signature');
 // Pair the consumer with the assembled producer, not a host policy marker.
 const composition=result==='AtmosphereTransport'
  ?'color*layer.transmission+layer.scatter':'color*(1.0-layer.a)+layer.rgb';
 const replacement=`fn atmosphereMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.z!=0u||any(gid.xy>=vec2u(uResolution()))){return;}
  let pixel=proPixelCoord(gid);let dims=textureDimensions(gbufHit0);
  if(u32(pixel.x)>=dims.x||u32(pixel.y)>=dims.y){return;}
  let flags=textureLoad(gbufHit2,pixel).b;
  let late=f32(i32(flags+0.01)/16)%2.0;
  if(late<0.5){return;}
  let staged=textureLoad(fxTemp,pixel);let hit=loadPrimaryHit(pixel);
  var color=staged.rgb;
  if(hit.t>0.0&&u.atmosphereParams.z>0.5&&!waterContains(uCamPos())){
    let rd=proCameraRay(proScreenUv(pixel,dims),vec2f(0.0),0.0);
    let layer=integrateAtmosphereToResolvedSurface(rd,hit.t);
    color=${composition};
  }
  textureStore(fxColor,pixel,vec4f(color,staged.a));
}`;
 return selector.selectStageModuleSource(source.replace(entry.text,replacement),'atmosphereMain');
}
