/** Empirical moments of actual physical lens samples only. Quarter-turn lens
 * samples are correlated: M2/(n*(n-1)) is NOT an unbiased variance of the mean.
 * No temporal policy, denoising, runtime registration or image/FPS acceptance.
 * Host owns distinct ping-pong outputs and immutable inputs/uniforms. */
export function createOpticalSampleMomentsWGSL({ thinLensCocSource } = {}) {
  if (typeof thinLensCocSource !== 'string' || !/^\s*fn thinLensCocRadius\s*\(/.test(thinLensCocSource)
    || (thinLensCocSource.match(/\bfn\s+/g) ?? []).length !== 1 || /@|\bvar\s*</.test(thinLensCocSource))
    throw TypeError('Canonical pure thinLensCocRadius source required');
  return thinLensCocSource + `
struct OpticalMomentsSettings {
  size:vec2u, sampleIndex:u32, sampleCount:u32,
  lens:vec4f,
};
@group(0) @binding(0) var<uniform> momentsSettings:OpticalMomentsSettings;
@group(0) @binding(1) var momentsSampleColor:texture_2d<f32>;
@group(0) @binding(2) var momentsHit0:texture_2d<f32>;
@group(0) @binding(3) var momentsHit2:texture_2d<f32>;
@group(0) @binding(4) var momentsPreviousMean:texture_2d<f32>;
@group(0) @binding(5) var momentsPreviousM2:texture_2d<f32>;
@group(0) @binding(6) var momentsPreviousGuide:texture_2d<f32>;
@group(0) @binding(7) var momentsPreviousCoverage:texture_2d<f32>;
@group(0) @binding(8) var momentsDemand:texture_2d<u32>;
@group(0) @binding(9) var momentsOutMean:texture_storage_2d<rgba32float,write>;
@group(0) @binding(10) var momentsOutM2:texture_storage_2d<rgba32float,write>;
@group(0) @binding(11) var momentsOutGuide:texture_storage_2d<rgba32float,write>;
@group(0) @binding(12) var momentsOutCoverage:texture_storage_2d<rgba32float,write>;

fn opticalMomentsFinite(value:vec4f)->bool {return all(abs(value)<vec4f(1.0e18));}
fn opticalMomentsMean(previous:vec3f,value:vec3f,count:f32)->vec3f {
  return previous+(value-previous)/count;
}
fn opticalMomentsM2(previous:vec3f,value:vec3f,oldMean:vec3f,newMean:vec3f)->vec3f {
  return previous+(value-oldMean)*(value-newMean);
}
fn opticalMomentsPreviousCountValid(previous:f32,index:u32)->bool {
  return index>0u&&previous==f32(index);
}
fn opticalMomentsZero(pixel:vec2i){
  textureStore(momentsOutMean,pixel,vec4f(0.0));
  textureStore(momentsOutM2,pixel,vec4f(0.0));
  textureStore(momentsOutGuide,pixel,vec4f(0.0));
  textureStore(momentsOutCoverage,pixel,vec4f(0.0));
}
@compute @workgroup_size(8,8)
fn opticalSampleMomentsMain(@builtin(global_invocation_id) gid:vec3u){
  let size=momentsSettings.size;
  if(gid.z!=0u||any(size==vec2u(0u))||any(size>vec2u(16384u))||any(gid.xy>=size)){return;}
  if(any(textureDimensions(momentsOutMean)!=size)||any(textureDimensions(momentsOutM2)!=size)||
     any(textureDimensions(momentsOutGuide)!=size)||any(textureDimensions(momentsOutCoverage)!=size)){return;}
  let pixel=vec2i(gid.xy);
  opticalMomentsZero(pixel);
  if(momentsSettings.sampleCount<4u||momentsSettings.sampleCount>4096u||momentsSettings.sampleCount%4u!=0u||
     momentsSettings.sampleIndex>=momentsSettings.sampleCount){return;}
  let lens=momentsSettings.lens;
  if(!opticalMomentsFinite(lens)||lens.x<0.0||lens.x>1.0e6||!(lens.y>0.0)||
     !(lens.z>=0.000001)||lens.z>1.0e6||lens.w!=f32(size.y)){return;}
  if(any(textureDimensions(momentsSampleColor)!=size)||any(textureDimensions(momentsHit0)!=size)||
     any(textureDimensions(momentsHit2)!=size)||any(textureDimensions(momentsPreviousMean)!=size)||
     any(textureDimensions(momentsPreviousM2)!=size)||any(textureDimensions(momentsPreviousGuide)!=size)||
     any(textureDimensions(momentsPreviousCoverage)!=size)||any(textureDimensions(momentsDemand)!=(size+7u)/8u)){return;}
  // No absent sample or previous state is fetched. Zero is not a physical sample.
  if((textureLoad(momentsDemand,pixel/8,0).r&1u)==0u){return;}
  let color=textureLoad(momentsSampleColor,pixel,0).rgb;
  let h0=textureLoad(momentsHit0,pixel,0);
  let h2=textureLoad(momentsHit2,pixel,0);
  // Sample alpha is metadata, never a physical sample count or radiance input.
  if(!all(abs(color)<=vec3f(65504.0))||!opticalMomentsFinite(h0)||!opticalMomentsFinite(h2)||h0.w==0.0||
     h2.x<0.0||h2.x>1.0||h2.y<0.0||h2.y>65504.0||h2.z<0.0||h2.z>65504.0||floor(h2.z)!=h2.z||
     h2.w< -1.0||h2.w>65504.0||floor(h2.w)!=h2.w){return;}
  let hit=h0.w>0.0;
  var unitNormal=vec3f(0.0);
  var logDepth=log2(1000001.0);
  if(hit){
    let length2=dot(h0.xyz,h0.xyz);
    if(!(length2>0.000000000001)||!(length2<1.0e12)){return;}
    unitNormal=h0.xyz*inverseSqrt(length2);
    logDepth=log2(1.0+h0.w);
  }
  let uv=(vec2f(gid.xy)+vec2f(0.5)-0.5*vec2f(size))/lens.w;
  let cosine=inverseSqrt(1.0+dot(uv,uv)*lens.z*lens.z);
  let radius=thinLensCocRadius(h0.w,lens.y,lens.x,lens.w/lens.z,cosine);
  if(!(radius>=0.0)||!(radius<=32.0)){return;}
  // Coverage is an indicator average, not receiver visibility or alpha.
  let flags=u32(h2.z);
  let coverage=vec4f(select(0.0,1.0,hit&&(flags&2u)!=0u),select(0.0,1.0,hit&&h2.w>=0.0),
    select(0.0,1.0,hit&&h2.y>0.001),select(0.0,1.0,!hit));
  var mean=vec4f(color,1.0);
  var m2=vec4f(0.0,0.0,0.0,radius);
  var guide=vec4f(unitNormal,logDepth);
  var fractions=coverage;
  if(momentsSettings.sampleIndex>0u){
    let oldMean=textureLoad(momentsPreviousMean,pixel,0);
    let oldM2=textureLoad(momentsPreviousM2,pixel,0);
    let oldGuide=textureLoad(momentsPreviousGuide,pixel,0);
    let oldCoverage=textureLoad(momentsPreviousCoverage,pixel,0);
    if(!opticalMomentsPreviousCountValid(oldMean.w,momentsSettings.sampleIndex)||
       !opticalMomentsFinite(oldMean)||!opticalMomentsFinite(oldM2)||!opticalMomentsFinite(oldGuide)||!opticalMomentsFinite(oldCoverage)||
       !all(abs(oldMean.rgb)<=vec3f(65504.0))||!all(oldM2.rgb>=vec3f(0.0))||oldM2.w<0.0||oldM2.w>32.0||
       !all(abs(oldGuide.xyz)<=vec3f(1.0001))||oldGuide.w<0.0||oldGuide.w>60.0||
       !all(oldCoverage>=vec4f(0.0))||!all(oldCoverage<=vec4f(1.0))){return;}
    let count=oldMean.w+1.0;
    let nextMean=opticalMomentsMean(oldMean.rgb,color,count);
    mean=vec4f(nextMean,count);
    m2=vec4f(opticalMomentsM2(oldM2.rgb,color,oldMean.rgb,nextMean),oldM2.w+(radius-oldM2.w)/count);
    guide=oldGuide+(vec4f(unitNormal,logDepth)-oldGuide)/count;
    fractions=oldCoverage+(coverage-oldCoverage)/count;
  }
  if(!opticalMomentsFinite(mean)||!opticalMomentsFinite(m2)||!opticalMomentsFinite(guide)||!opticalMomentsFinite(fractions)||
     !all(m2.rgb>=vec3f(0.0))||!all(fractions>=vec4f(0.0))||!all(fractions<=vec4f(1.0))){return;}
  textureStore(momentsOutMean,pixel,mean);
  textureStore(momentsOutM2,pixel,m2);
  textureStore(momentsOutGuide,pixel,guide);
  textureStore(momentsOutCoverage,pixel,fractions);
}
`;
}
