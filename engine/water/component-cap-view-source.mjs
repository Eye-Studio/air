/** Shared optical glue; caller assembles the authoritative pure cap ray library first. */
export function createComponentCapViewSource(){return `
const GLV_CAP_FEATURE_BASE:u32=32u;
@group(0) @binding(3) var<storage,read> liquidComponents:array<vec4f>;
fn glvCapsAdmitted()->bool{
  if(arrayLength(&liquidComponents)<8194u||arrayLength(&liquidStatus)<8u){return false;}
  let h=bitcast<vec4u>(liquidComponents[0]);let f=bitcast<vec4u>(liquidField[0]);
  let m=liquidComponents[1];
  return sparsePublicationAdmitted()&&liquidStatus[5]>0u&&h.x==2u&&h.y==f.w
    &&h.y<=8192u&&h.z<=h.y&&h.z==liquidStatus[6]&&h.w==0u
    &&jointViewFinite4(m)&&m.x==GLV_FLOOR_Y&&m.y>0.0&&m.z>0.0&&m.w>m.z
    &&bitcast<u32>(m.z)==bitcast<u32>(liquidField[2].x)
    &&bitcast<u32>(m.w)==bitcast<u32>(liquidField[1].y);
}
fn jointViewFinite4(v:vec4f)->bool{return all(abs(v)<=vec4f(3.4028234663852886e38));}
fn glvCapSample(p:vec3f)->vec3f{
  if(!glvCapsAdmitted()){return vec3f(0.0);}
  let h=bitcast<vec4u>(liquidComponents[0]);var phi=-1.0e30;
  for(var i=0u;i<h.y;i++){
    let c=liquidComponents[2u+i];if(c.w==0.0){continue;}
    phi=max(phi,massCapSample(c.xyz,liquidComponents[1].x,c.w,p));
  }
  return vec3f(phi,1.0,select(0.0,1.0,phi>=0.0));
}
fn glvCapUnionSide(p:vec3f,rd:vec3f)->i32{
  if(!glvCapsAdmitted()){return -1;}
  let coarse=sparseLiquidSample(p);if(coarse.y!=1.0){return -1;}
  var side=select(0,1,coarse.x>0.0);
  if(coarse.x==0.0){side=sparseLiquidSideOnIso(p,rd);if(side<0){return -1;}}
  let h=bitcast<vec4u>(liquidComponents[0]);let floor=liquidComponents[1].x;
  for(var i=0u;i<h.y;i++){
    let c=liquidComponents[2u+i];if(c.w==0.0){continue;}
    let phi=massCapSample(c.xyz,floor,c.w,p);
    if(phi>0.0){side=1;}
    if(phi==0.0){
      var normal=vec3f(0.0,-1.0,0.0);
      if(p.y!=floor){let delta=p-c.xyz;let l=length(delta);if(!(l>0.0)){return -1;}normal=delta/l;}
      let known=massCapRayIntervalFromBoundary(c.xyz,floor,c.w,p,rd,normal);
      if(known.valid!=1u){return -1;}side=max(side,i32(known.startsInside));
    }
  }
  return side;
}
fn glvCapBoxPossible(c:vec4f,ro:vec3f,rd:vec3f,tMin:f32,tMax:f32)->bool{
  let padding=8.0*1.1920929e-7*(abs(ro)+abs(c.xyz)+vec3f(c.w))+vec3f(1.0e-30);
  let lo=c.xyz-vec3f(c.w)-padding;let hi=c.xyz+vec3f(c.w)+padding;
  var enter=tMin;var exit=tMax;
  for(var axis=0u;axis<3u;axis++){
    if(rd[axis]==0.0){if(ro[axis]<lo[axis]||ro[axis]>hi[axis]){return false;}continue;}
    if(abs(rd[axis])<1.0e-20){return true;}
    let a=(lo[axis]-ro[axis])/rd[axis];let b=(hi[axis]-ro[axis])/rd[axis];
    if(!massCapRayFinite(a)||!massCapRayFinite(b)){return true;}
    let guard=16.0*1.1920929e-7*(abs(a)+abs(b))+1.0e-30;
    enter=max(enter,min(a,b)-guard);exit=min(exit,max(a,b)+guard);
    if(enter>exit){return false;}
  }
  return true;
}
fn glvCapBoundaryLocal(c:vec4f,p:vec3f,normal:vec3f)->vec3f{
  let floor=liquidComponents[1].x;
  if(p.y==floor&&all(normal==vec3f(0.0,-1.0,0.0))){
    return vec3f(p.x-c.x,floor-c.y,p.z-c.z);
  }
  return normal*c.w;
}
fn glvCapBoundaryPoint(p:vec3f,feature:u32,normal:vec3f)->vec3f{
  let c=liquidComponents[2u+feature-GLV_CAP_FEATURE_BASE];
  let local=glvCapBoundaryLocal(c,p,normal);
  return c.xyz+local;
}
fn glvNearestCaps(ro:vec3f,rd:vec3f,rayMin:f32,originFeature:u32,originNormal:vec3f,
  pose:GlvPose,dims:vec4f,best:ptr<function,GlvHit>,diag:ptr<function,u32>){
  if(!glvCapsAdmitted()){*diag=GLV_DIAG_LIQUID_INVALID;return;}
  let h=bitcast<vec4u>(liquidComponents[0]);let floor=liquidComponents[1].x;
  for(var i=0u;i<h.y;i++){
    let c=liquidComponents[2u+i];if(c.w==0.0){continue;}
    if(!glvCapBoxPossible(c,ro,rd,rayMin,min((*best).t,1.0e4))){continue;}
    var interval:MassCapRayInterval;
    let feature=GLV_CAP_FEATURE_BASE+i;
    if(originFeature==feature){
      let local=glvCapBoundaryLocal(c,ro,originNormal);
      interval=massCapRayIntervalFromBoundary(vec3f(0.0),floor-c.y,c.w,local,rd,originNormal);
    }else{
      interval=massCapRayInterval(c.xyz,floor,c.w,ro,rd,rayMin,min((*best).t,1.0e4));
    }
    if(interval.valid!=1u){*diag=select(7u,8u,originFeature==feature);return;}
    if(interval.hit!=1u){continue;}
    let inside=interval.startsInside==1u;
    let t=select(interval.enter,interval.exit,inside);
    let normal=select(interval.enterNormal,interval.exitNormal,inside);
    // The clipping disk coincides with the opaque floor, never water-to-air.
    if(all(normal==vec3f(0.0,-1.0,0.0))&&floor>c.y-c.w){continue;}
    // Artificial interval clips have no geometric normal and are not interfaces.
    if(t<=rayMin||t>=(*best).t||dot(normal,normal)==0.0){continue;}
    if(glvGlassContainsLocal(glvRotateInv(pose.quat,ro+rd*t-pose.pos),dims)){continue;}
    (*best).t=t;(*best).normal=normal;(*best).kind=GLV_SURF_WATER;(*best).feature=feature;
    (*best).waterBefore=select(0u,1u,inside);(*best).waterAfter=select(1u,0u,inside);
  }
}
`;}
