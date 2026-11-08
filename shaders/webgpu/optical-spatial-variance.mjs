/** Geometry-weighted dispersion of neighboring physical means. Output RGB is
 * an uncertainty PROXY in M2-like units, NOT physical M2, confidence or an
 * unbiased variance estimator. Never feed this back into sample accumulation.
 * Inputs are immutable; output is a distinct texture. No runtime registration. */
export function createOpticalSpatialVarianceWGSL() {
  const loop = accumulation => `
  for(var y=-3;y<=3;y++){for(var x=-3;x<=3;x++){
    if(f32(x*x+y*y)>support*support){continue;}
    let p=pixel+vec2i(x,y);
    if(any(p<vec2i(0))||any(p>=vec2i(frame.size))){continue;}
    if((textureLoad(demand,p/8,0).r&1u)==0u){continue;}
    let other=textureLoad(originalMean,p,0);
    let otherMoments=textureLoad(empiricalM2,p,0);
    let otherGuide=textureLoad(distributionGuide,p,0);
    let otherCoverage=textureLoad(classCoverage,p,0);
    if(other.w!=center.w||!opticalSpatialValid(other,otherMoments,otherGuide,otherCoverage)){continue;}
    let weight=kernel[u32(x+3)]*kernel[u32(y+3)]*
      opticalSpatialGeometryWeight(moments,guide,coverage,otherMoments,otherGuide,otherCoverage,center.w);
    if(!(weight>0.0)){continue;}
    ${accumulation}
  }}
`;
  return `
struct FilterFrame { size:vec2u, step:u32, reserved:u32, policy:vec4f, };
@group(0) @binding(0) var<uniform> frame:FilterFrame;
@group(0) @binding(1) var originalMean:texture_2d<f32>;
@group(0) @binding(2) var empiricalM2:texture_2d<f32>;
@group(0) @binding(3) var distributionGuide:texture_2d<f32>;
@group(0) @binding(4) var classCoverage:texture_2d<f32>;
@group(0) @binding(5) var demand:texture_2d<u32>;
@group(0) @binding(6) var proxyOut:texture_storage_2d<rgba32float,write>;
fn opticalSpatialFinite(v:vec4f)->bool{return all(abs(v)<vec4f(1.0e18));}
fn opticalSpatialValid(mean:vec4f,moments:vec4f,guide:vec4f,coverage:vec4f)->bool{
  return opticalSpatialFinite(mean)&&opticalSpatialFinite(moments)&&opticalSpatialFinite(guide)&&opticalSpatialFinite(coverage)&&
    mean.w>=2.0&&mean.w<=4096.0&&floor(mean.w)==mean.w&&all(abs(mean.rgb)<=vec3f(65504.0))&&
    all(moments.rgb>=vec3f(0.0))&&moments.w>=0.0&&moments.w<=32.0&&
    all(abs(guide.xyz)<=vec3f(1.0001))&&dot(guide.xyz,guide.xyz)<=1.001&&guide.w>=0.0&&guide.w<=60.0&&
    all(coverage>=vec4f(0.0))&&all(coverage<=vec4f(1.0));
}
fn opticalSpatialCoverageSpread(coverage:vec4f,count:f32)->f32{
  return dot(coverage*(vec4f(1.0)-coverage),vec4f(1.0))/count;
}
fn opticalSpatialGeometryWeight(moments:vec4f,guide:vec4f,coverage:vec4f,
  otherMoments:vec4f,otherGuide:vec4f,otherCoverage:vec4f,count:f32)->f32{
  let spread=opticalSpatialCoverageSpread(coverage,count);
  let otherSpread=opticalSpatialCoverageSpread(otherCoverage,count);
  let normalDelta=guide.xyz-otherGuide.xyz;
  let normalScale=frame.policy.z+max(0.0,1.0-dot(guide.xyz,guide.xyz))+max(0.0,1.0-dot(otherGuide.xyz,otherGuide.xyz));
  let normalWeight=exp(-dot(normalDelta,normalDelta)/normalScale);
  let classDelta=coverage-otherCoverage;
  let classWeight=exp(-dot(classDelta,classDelta)/(0.01+spread+otherSpread));
  let depthScale=frame.policy.w+0.03*(moments.w+otherMoments.w)+sqrt(spread+otherSpread);
  let depthWeight=exp(-abs(guide.w-otherGuide.w)/depthScale);
  return normalWeight*classWeight*depthWeight;
}
fn opticalSpatialProxy(empirical:vec3f,deviation:vec3f,weight:f32,count:f32)->vec3f{
  return max(empirical,deviation/weight*count*(count-1.0));
}
@compute @workgroup_size(8,8)
fn opticalSpatialVarianceMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.z!=0u||any(frame.size==vec2u(0u))||any(frame.size>vec2u(16384u))||any(gid.xy>=frame.size)||
     any(textureDimensions(proxyOut)!=frame.size)){return;}
  let pixel=vec2i(gid.xy);
  textureStore(proxyOut,pixel,vec4f(0.0));
  if(frame.step!=1u||frame.reserved!=0u||!all(frame.policy>vec4f(0.0))||!all(frame.policy<=vec4f(16.0))){return;}
  if(any(textureDimensions(originalMean)!=frame.size)||any(textureDimensions(empiricalM2)!=frame.size)||
     any(textureDimensions(distributionGuide)!=frame.size)||any(textureDimensions(classCoverage)!=frame.size)||
     any(textureDimensions(demand)!=(frame.size+7u)/8u)){return;}
  if((textureLoad(demand,pixel/8,0).r&1u)==0u){return;}
  let center=textureLoad(originalMean,pixel,0);
  let moments=textureLoad(empiricalM2,pixel,0);
  let guide=textureLoad(distributionGuide,pixel,0);
  let coverage=textureLoad(classCoverage,pixel,0);
  if(!opticalSpatialValid(center,moments,guide,coverage)){return;}
  let support=min(3.0,moments.w*0.5);
  if(support<1.0){textureStore(proxyOut,pixel,moments);return;}
  let kernel=array<f32,7>(1.0,6.0,15.0,20.0,15.0,6.0,1.0);
  var weightedMean=vec3f(0.0);var weightSum=0.0;
${loop('weightedMean+=other.rgb*weight;weightSum+=weight;')}
  if(!(weightSum>0.0)||!(weightSum<1.0e18)){return;}
  weightedMean=weightedMean/weightSum;
  // Second centered pass: do not subtract E[x]^2 from E[x^2].
  var deviation=vec3f(0.0);
${loop('let delta=other.rgb-weightedMean;deviation+=delta*delta*weight;')}
  let proxy=vec4f(opticalSpatialProxy(moments.rgb,deviation,weightSum,center.w),moments.w);
  if(!opticalSpatialFinite(proxy)||!all(proxy.rgb>=vec3f(0.0))){return;}
  textureStore(proxyOut,pixel,proxy);
}
`;
}
