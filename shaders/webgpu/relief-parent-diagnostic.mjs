/** QA-only output layout: x,rawY,latitude,longitude,raw texel extrema,
 * coarse height,composed parent height, hierarchy(completeness,visits).
 * These channels are NOT AirReliefFieldBounds and must never be consumed as it.
 */
export const reliefParentDiagnosticWgsl=`
@compute @workgroup_size(64) fn airReliefParentDiagnostic(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&splitCases)||i>=arrayLength(&splitWork)){return;}let c=splitCases[i];
  var b=airReliefUnknown();
  let coordinate=airParentCoordinateBounds(uCamPos(),uBodyCenter(),uGravityBodyRadius(),uCameraHeight(),c.ro.xyz,c.rd.xyz,c.time.xy,u32(globalRelief[2]),u32(globalRelief[3]));
  b.field=coordinate.x;b.parent=coordinate.rawY;b.altitude=coordinate.latitude;b.mask=coordinate.longitude;
  if(airIvValid(coordinate.x)&&airIvValid(coordinate.rawY)){
    let rect=vec4i(i32(floor(coordinate.x.x)),i32(floor(coordinate.rawY.x)),i32(floor(coordinate.x.y))+2,i32(floor(coordinate.rawY.y))+2);
    let query=heightEnvelopeRect(c.bases.x,rect,512u);
    b.actorHeight=query.xy;b.cameraWeight=query.zw;
    b.actorWeight=airParentGridBilinear(c.bases.x,rect,512u);
    b.cameraHeight=airParentGridHeightBounds(coordinate,c.bases.x,c.bases.y,globalRelief[9]!=0.0,vec2u(u32(globalRelief[11]),u32(globalRelief[12])),512u);
  }
  splitWork[i]=AirReliefQueryWork(b,vec4u(0x44494147u,0u,0u,0u));
}
`;
