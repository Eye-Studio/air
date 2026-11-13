import {createCoveredStaticSunShadowLookupWGSL,staticSunShadowReceiverEntries} from './static-sun-shadow.mjs';

export const atmosphereShadowMapEntries=()=>staticSunShadowReceiverEntries(4);

/** Optional finite primary transport only. Unknown coverage uses the original
 * solar query. Host owns map completeness, Sun direction and scene generation. */
export function withAtmosphereShadowMap(source,selector,{group=2}={}){
  if(typeof source!=='string'||typeof selector?.functionRange!=='function'
    ||!Number.isInteger(group)||group<0||group>3)throw TypeError('Atmosphere source, selector and bind group required');
  if(source.includes('atmosphereMappedSunSample')||new RegExp('@group\\s*\\(\\s*'+group+'\\s*\\)').test(source))
    throw Error('Fresh atmosphere source and unused shadow group required');
  const once=(text,a,b)=>{if(text.split(a).length!==2)throw Error('Atmosphere map source contract drift: '+a);return text.replace(a,b);};
  const range=n=>selector.functionRange(source,n);
  const optical=range('opticalDepthToSun').text;
  const blocked=`  let up = normalize(pos - uBodyCenter());
  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);
  if (blocked > 0.0) {
    return -1.0;
  }
`;
  const unoccluded=once(once(optical,'fn opticalDepthToSun(','fn atmosphereMappedOpticalDepth('),blocked,'');
  let segment=range('integrateAtmosphereSegment').text;
  segment=once(segment,'fn integrateAtmosphereSegment(','fn integrateAtmosphereSegmentWithShadowMap(');
  segment=once(segment,'    var odSun = -1.0;','    var mappedSun = vec2f(-1.0,0.0);\n    var odSun = -1.0;');
  segment=once(segment,'      odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);',
    '      mappedSun = atmosphereMappedSunSample(samplePos, sunDir, atmosphereRadius, scaleHeight);\n      odSun = mappedSun.x;');
  segment=once(segment,'scatter = scatter + transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w);',
    'scatter = scatter + transView * transSun * segmentScatter * solarIrradiance(u.sunDirIntensity.w) * mappedSun.y;');
  const apply=range('applyProEffectsAtmos');
  const changed=once(apply.text,'atmosphereLayer = integrateAtmosphereToResolvedSurface(rd, hit1.t);',
    'atmosphereLayer = integrateAtmosphereSegmentWithShadowMap(rd, hit1.t, false);');
  const resources=createCoveredStaticSunShadowLookupWGSL()+`
struct AtmosphereShadowMapFrame {localToShadow:mat4x4f,inputToLocal:mat4x4f,params:vec4f,}
@group(${group}) @binding(0) var<uniform> atmosphereShadowFrame:AtmosphereShadowMapFrame;
@group(${group}) @binding(1) var atmosphereShadowMap:texture_depth_2d;
fn atmosphereMappedSunSample(pos:vec3f,sunDir:vec3f,atmosphereRadius:f32,scaleHeight:f32)->vec2f{
 let up=normalize(pos-uBodyCenter());
 let origin=pos+up*SURFACE_RAY_BIAS;
 let local=atmosphereShadowFrame.inputToLocal*vec4f(origin,1.0);
 if(local.w!=1.0||any((bitcast<vec4u>(local)&vec4u(0x7f800000u))==vec4u(0x7f800000u))){
   return vec2f(opticalDepthToSun(pos,sunDir,atmosphereRadius,scaleHeight),1.0);
 }
 let coverage=coveredStaticSunShadowVisibility(atmosphereShadowMap,atmosphereShadowFrame.localToShadow,
   local.xyz,atmosphereShadowFrame.params.y,atmosphereShadowFrame.params.x>0.5);
 if(coverage.x<0.5){return vec2f(opticalDepthToSun(pos,sunDir,atmosphereRadius,scaleHeight),1.0);}
 if(coverage.y<=0.0){return vec2f(-1.0,0.0);}
 return vec2f(atmosphereMappedOpticalDepth(pos,sunDir,atmosphereRadius,scaleHeight),coverage.y);
}
`;
  return source.slice(0,apply.start)+changed+source.slice(apply.end)+'\n'+resources+'\n'+unoccluded+'\n'+segment;
}
