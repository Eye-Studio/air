/** Spatial reconstruction of actual aperture samples, not another DOF operator.
 * Empirical moments are uncertainty proxies for the correlated lens sequence;
 * no statistical confidence or temporal/motion acceptance is implied. Binding 3
 * may carry a separately captured spatial uncertainty proxy in M2-like units;
 * that proxy must never overwrite the physical sample accumulator. */
export function createOpticalVarianceFilterWGSL() {
  return `
struct FilterFrame { size:vec2u, step:u32, reserved:u32, policy:vec4f, };
@group(0) @binding(0) var<uniform> frame:FilterFrame;
@group(0) @binding(1) var inputColor:texture_2d<f32>;
@group(0) @binding(2) var originalMean:texture_2d<f32>;
@group(0) @binding(3) var empiricalM2:texture_2d<f32>;
@group(0) @binding(4) var distributionGuide:texture_2d<f32>;
@group(0) @binding(5) var classCoverage:texture_2d<f32>;
@group(0) @binding(6) var demand:texture_2d<u32>;
@group(0) @binding(7) var filtered:texture_storage_2d<rgba32float,write>;
fn opticalEmpiricalVariance(m2:vec3f,count:f32)->vec3f{
  return max(m2,vec3f(0.0))/max(count*(count-1.0),1.0);
}
fn opticalCoverageSpread(p:vec4f,count:f32)->f32{
  let v=max(p*(vec4f(1.0)-p),vec4f(0.0));return dot(v,vec4f(1.0))/max(count,1.0);
}
@compute @workgroup_size(8,8)
fn opticalVarianceFilterMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.z!=0u||any(gid.xy>=frame.size)||frame.reserved!=0u||
     (frame.step!=1u&&frame.step!=2u&&frame.step!=4u)||
     !all(frame.policy>vec4f(0.0))||!all(frame.policy<=vec4f(16.0))){return;}
  if(any(textureDimensions(inputColor)!=frame.size)||any(textureDimensions(originalMean)!=frame.size)||
     any(textureDimensions(empiricalM2)!=frame.size)||any(textureDimensions(distributionGuide)!=frame.size)||
     any(textureDimensions(classCoverage)!=frame.size)||any(textureDimensions(filtered)!=frame.size)||
     any(textureDimensions(demand)!=(frame.size+7u)/8u)){return;}
  let pixel=vec2i(gid.xy);let center=textureLoad(originalMean,pixel,0);
  if((textureLoad(demand,pixel/8,0).r&1u)==0u||center.w<2.0){textureStore(filtered,pixel,vec4f(0.0));return;}
  let incoming=textureLoad(inputColor,pixel,0);
  let moments=textureLoad(empiricalM2,pixel,0);
  let support=min(frame.policy.x,max(0.0,moments.w)*0.5);
  if(support<1.0){textureStore(filtered,pixel,incoming);return;}
  let guide=textureLoad(distributionGuide,pixel,0);let coverage=textureLoad(classCoverage,pixel,0);
  let variance=opticalEmpiricalVariance(moments.rgb,center.w);
  let normalSpread=max(0.0,1.0-dot(guide.xyz,guide.xyz));
  let coverageSpread=opticalCoverageSpread(coverage,center.w);
  let kernel=array<f32,5>(1.0,4.0,6.0,4.0,1.0);
  var color=vec3f(0.0);var weightSum=0.0;
  for(var y=-2;y<=2;y++){for(var x=-2;x<=2;x++){
    let offset=vec2i(x,y)*i32(frame.step);
    if(dot(vec2f(offset),vec2f(offset))>support*support){continue;}
    let p=pixel+offset;if(any(p<vec2i(0))||any(p>=vec2i(frame.size))){continue;}
    if((textureLoad(demand,p/8,0).r&1u)==0u){continue;}
    let other=textureLoad(originalMean,p,0);if(other.w!=center.w){continue;}
    let otherMoments=textureLoad(empiricalM2,p,0);let otherGuide=textureLoad(distributionGuide,p,0);
    let otherCoverage=textureLoad(classCoverage,p,0);
    let delta=center.rgb-other.rgb;
    let relativeFloor=vec3f(0.000001)+0.0001*(abs(center.rgb)+abs(other.rgb))*(abs(center.rgb)+abs(other.rgb));
    let colorScale=(variance+opticalEmpiricalVariance(otherMoments.rgb,other.w))*frame.policy.y+relativeFloor;
    let colorWeight=exp(-dot(delta*delta/colorScale,vec3f(1.0)));
    let normalDelta=guide.xyz-otherGuide.xyz;
    let normalScale=frame.policy.z+normalSpread+max(0.0,1.0-dot(otherGuide.xyz,otherGuide.xyz));
    let normalWeight=exp(-dot(normalDelta,normalDelta)/normalScale);
    let otherSpread=opticalCoverageSpread(otherCoverage,other.w);
    let classDelta=coverage-otherCoverage;
    let classWeight=exp(-dot(classDelta,classDelta)/(0.01+coverageSpread+otherSpread));
    let depthScale=frame.policy.w+0.03*(moments.w+otherMoments.w)+sqrt(coverageSpread+otherSpread);
    let depthWeight=exp(-abs(guide.w-otherGuide.w)/max(depthScale,0.0001));
    let weight=kernel[u32(x+2)]*kernel[u32(y+2)]*colorWeight*normalWeight*classWeight*depthWeight;
    color+=textureLoad(inputColor,p,0).rgb*weight;weightSum+=weight;
  }}
  textureStore(filtered,pixel,vec4f(select(incoming.rgb,color/max(weightSum,0.000001),weightSum>0.0),incoming.w));
}
`;
}
