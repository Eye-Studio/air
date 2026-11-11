/** OFF five-dispatch/four-pipeline decomposition of the qualified field graph.
 * One shared point stage selects actor/camera by immutable per-dispatch role.
 * Separate compute passes order storage writes. Host owns one generation/view
 * and matching case/work counts. No renderer registration or platform bindings.
 */
export const reliefQueryStagesWgsl=`
struct AirReliefQueryCase { ro:vec4f,rd:vec4f,time:vec4f,bases:vec4u,samples0:vec4f,samples1:vec4f, }
struct AirReliefQueryWork { bound:AirReliefFieldBounds,state:vec4u, }
struct AirReliefQueryRole { value:vec4u, }
@group(1) @binding(1) var<storage,read> splitCases:array<AirReliefQueryCase>;
@group(1) @binding(2) var<storage,read_write> splitWork:array<AirReliefQueryWork>;
@group(1) @binding(3) var<uniform> splitRole:AirReliefQueryRole;
@compute @workgroup_size(64) fn airReliefRadialStage(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&splitCases)||i>=arrayLength(&splitWork)){return;}let c=splitCases[i];
  splitWork[i]=AirReliefQueryWork(airReliefUnknown(),vec4u(0u,1u,0u,0u));
  if(globalRelief[0]!=4.0||globalRelief[1]!=1.0||globalRelief[u32(globalRelief[15])]!=1.0){return;}
  let altitude=airRadialAltitudeBounds(uCamPos(),uBodyCenter(),uGravityBodyRadius(),uCameraHeight(),c.ro.xyz,c.rd.xyz,c.time.xy);
  if(!airIvValid(altitude)){return;}splitWork[i].bound.altitude=altitude;splitWork[i].state.x=1u;
}
@compute @workgroup_size(64) fn airReliefPointStage(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&splitCases)||i>=arrayLength(&splitWork)){return;}let c=splitCases[i];let role=splitRole.value.x;
  if(role>1u){splitWork[i].state.x=0u;return;}
  if(role==0u){
    if(splitWork[i].state.x!=1u){return;}
    if(splitWork[i].state.y!=1u){splitWork[i].state.x=0u;return;}splitWork[i].state.y|=2u;
  }else{
    if(splitWork[i].state.x!=3u){return;}
    if(splitWork[i].state.y!=7u){splitWork[i].state.x=0u;return;}splitWork[i].state.y|=8u;
  }
  let actor=u32(globalRelief[15]);let descriptor=select(actor,u32(globalRelief[actor+37u]),role==1u);
  let frame=globalReliefPointFrameAt(descriptor);let coordinate=airPointCoordinateBounds(frame,c.ro.xyz,c.rd.xyz,c.time.xy);
  let base=select(c.bases.z,c.bases.w,role==1u);
  let sample=airPointGridBounds(base,coordinate.x,coordinate.y,frame.up.w,512u);
  if(!airIvValid(sample.height)||!airIvValid(sample.weight)){splitWork[i].state.x=0u;return;}
  if(role==0u){
    let mask=airPointActorMaskBounds(coordinate.x,coordinate.y,u32(frame.east.w),u32(frame.north.w),globalRelief[actor+38u]);
    if(!airIvValid(mask)){splitWork[i].state.x=0u;return;}
    splitWork[i].bound.actorHeight=sample.height;splitWork[i].bound.actorWeight=sample.weight;splitWork[i].bound.mask=mask;
    splitWork[i].state.x=select(3u,2u,all(sample.weight==vec2f(1.0))&&all(mask==vec2f(0.0)));
  }else{splitWork[i].bound.cameraHeight=sample.height;splitWork[i].bound.cameraWeight=sample.weight;}
}
@compute @workgroup_size(64) fn airReliefParentStage(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&splitCases)||i>=arrayLength(&splitWork)){return;}let c=splitCases[i];
  if(splitWork[i].state.x!=3u){return;}
  if(splitWork[i].state.y!=3u){splitWork[i].state.x=0u;return;}splitWork[i].state.y|=4u;
  let coordinate=airParentCoordinateBounds(uCamPos(),uBodyCenter(),uGravityBodyRadius(),uCameraHeight(),c.ro.xyz,c.rd.xyz,c.time.xy,u32(globalRelief[2]),u32(globalRelief[3]));
  let parent=airParentGridHeightBounds(coordinate,c.bases.x,c.bases.y,globalRelief[9]!=0.0,vec2u(u32(globalRelief[11]),u32(globalRelief[12])),512u);
  if(!airIvValid(parent)){splitWork[i].state.x=0u;return;}splitWork[i].bound.parent=parent;
}
@compute @workgroup_size(64) fn airReliefComposeStage(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&splitCases)||i>=arrayLength(&splitWork)){return;}
  let status=splitWork[i].state.x;let flags=splitWork[i].state.y;var b=airReliefUnknown();
  if(status==2u&&flags==3u){
    let v=splitWork[i].bound;let field=airIvSub(v.altitude,v.actorHeight);
    if(airIvValid(field)){b=AirReliefFieldBounds(field,airIvInvalid(),v.altitude,v.mask,v.actorHeight,v.actorWeight,airIvInvalid(),airIvInvalid(),vec4u(1u,0u,0u,0u));}
  }else if(status==3u&&flags==15u){
    let v=splitWork[i].bound;let height=airHeightPolynomialBounds(v.parent,v.actorHeight,v.cameraHeight,v.actorWeight,v.cameraWeight,v.mask);
    let field=airIvSub(v.altitude,height);
    if(airIvValid(field)){b=AirReliefFieldBounds(field,v.parent,v.altitude,v.mask,v.actorHeight,v.actorWeight,v.cameraHeight,v.cameraWeight,vec4u(2u,0u,0u,0u));}
  }
  splitWork[i].bound=b;splitWork[i].state=vec4u(4u,flags|16u,status,0u);
}
`;
