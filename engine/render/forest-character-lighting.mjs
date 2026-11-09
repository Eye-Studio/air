import {disabledSunShadowReceiver,packStaticSunShadowReceiver} from './static-sun-shadow-receiver.mjs';
import {createStaticSunShadowLookupWGSL} from '../../shaders/webgpu/static-sun-shadow.mjs';
import {createLocalFogVolumeWGSL} from '../../shaders/webgpu/local-fog-volume.mjs';
import {packCascadedSunShadowReceiver} from './cascaded-sun-shadow-receiver.mjs';
import {createCascadedSunShadowLookupWGSL} from '../../shaders/webgpu/cascaded-sun-shadow.mjs';

const vector=(value,name)=>{
  const result=Array.isArray(value)||ArrayBuffer.isView(value)?Array.from(value):['x','y','z'].map(k=>value?.[k]);
  if(result.length!==3||!result.every(Number.isFinite))throw TypeError(`Finite forest ${name} vec3 required`);
  return result;
};
function validateVolume(volume){
  if(volume?.kind!=='local-fog-ellipsoid-v1')throw TypeError('Forest local fog volume required');
  vector(volume.center,'fog center');
  const radii=vector(volume.radii,'fog radii');
  if(!radii.every(v=>v>0&&v<=1e6)||!Number.isFinite(volume.coreRadius)||volume.coreRadius<0||!(Math.fround(volume.coreRadius)<1)
    ||!Number.isFinite(volume.extinction)||volume.extinction<0||volume.extinction>1e6)throw RangeError('Bounded forest fog parameters required');
  if(!Array.isArray(volume.axes)||volume.axes.length!==3)throw TypeError('Forest fog axes required');
  const axes=volume.axes.map(a=>vector(a,'fog axis'));
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)if(Math.abs(axes[i].reduce((s,v,k)=>s+v*axes[j][k],0)-Number(i===j))>1e-8)
    throw RangeError('Orthonormal forest fog axes required');
}

// Optional browser-only group 1: 240B uniform + depth32float map. Positions
// remain camera-relative WORLD axes, not view-normal or forest-local axes.
// Layout: shadow matrix 0B, input-to-caster 64B, shadow gates/bias 128B,
// input-to-fog 144B, world Sun/core 208B, extinction/fog gate 224B.
// Shared analytic field attenuates ONLY incident direct Sun, even with shadows
// off. Camera-leg fog remains the existing later composition. Occluded sky/fog
// irradiance and multiple scattering/GI are OPEN, not approximated here.
// CPU/mock evidence: tests/forest-character-lighting.test.mjs. Actual backend
// pipeline execution, per-fragment images and ordinary-view timing are separate
// coordinator gates. Native continues consuming unchanged default surface WGSL.
export function packForestCharacterLighting({shadow,nearShadow=null,cascadedSunShadows=false,anchor,axes,view,volume,sunDir,shadows=false,fog=false}){
  if(typeof shadows!=='boolean'||typeof fog!=='boolean')throw TypeError('Boolean forest receiver gates required');
  if(typeof cascadedSunShadows!=='boolean')throw TypeError('Boolean character cascade capability required');
  const origin=vector(view?.renderOrigin,'render origin'),offset=vector(view?.camPos??[0,0,0],'camera offset');
  if(volume!=null)validateVolume(volume);
  if(fog&&!volume)throw TypeError('Enabled forest fog volume required');
  const packet=new Float32Array(cascadedSunShadows?80:60);
  packet.set(shadow?packStaticSunShadowReceiver({shadow,anchor,axes,
    inputOrigin:view.renderOrigin,inputOffset:view.camPos,enabled:shadows}):disabledSunShadowReceiver());
  if(fog&&volume){
    const delta=origin.map((v,i)=>(v-volume.center[i])+offset[i]);
    for(let row=0;row<3;row++){
      for(let col=0;col<3;col++)packet[36+col*4+row]=volume.axes[row][col]/volume.radii[row];
      packet[48+row]=volume.axes[row].reduce((s,a,i)=>s+a*delta[i],0)/volume.radii[row];
    }
    packet[51]=1;
    const sun=vector(sunDir,'Sun direction'),length=Math.hypot(...sun);
    if(!(length>0)||!Number.isFinite(length))throw RangeError('Forest Sun direction required');
    packet.set(sun.map(v=>v/length),52);
    packet[55]=volume.coreRadius;packet[56]=volume.extinction;packet[57]=1;
  }
  if(cascadedSunShadows&&shadow){
    const cascade=packCascadedSunShadowReceiver({shadow,nearShadow,anchor,axes,
      inputOrigin:view.renderOrigin,inputOffset:view.camPos,enabled:shadows});
    packet.set(cascade.subarray(36),60);
  }
  if(!packet.every(Number.isFinite))throw RangeError('Finite forest character packet required');
  return packet;
}

export function createForestCharacterShader(surface,{cascadedSunShadows=false}={}){
  if(typeof cascadedSunShadows!=='boolean')throw TypeError('Boolean character cascade capability required');
  const old='let sunScale = u.sunDir.w * u.lighting.x * 0.06;';
  if(surface.split(old).length!==2)throw Error('Unreviewed character solar expression');
  const source=createStaticSunShadowLookupWGSL()+createLocalFogVolumeWGSL()+`
struct ForestCharacterLighting {
 localToShadow:mat4x4f, inputToLocal:mat4x4f, shadowParams:vec4f,
 inputToFog:mat4x4f, sunCore:vec4f, medium:vec4f,
}
@group(1) @binding(0) var<uniform> forestCharacter:ForestCharacterLighting;
@group(1) @binding(1) var forestCharacterMap:texture_depth_2d;
fn forestCharacterDirect(position:vec3f)->f32{
 var transmission=1.0;
 if(forestCharacter.shadowParams.x>0.5){
  let local=(forestCharacter.inputToLocal*vec4f(position,1.0)).xyz;
  transmission=staticSunShadowVisibility(forestCharacterMap,forestCharacter.localToShadow,local,forestCharacter.shadowParams.y);
 }
 if(forestCharacter.medium.y>0.5){
  let o=(forestCharacter.inputToFog*vec4f(position,1.0)).xyz;
  let d=(forestCharacter.inputToFog*vec4f(forestCharacter.sunCore.xyz,0.0)).xyz;
  transmission*=exp(-localFogOpticalDepth(o,d,1.0e9,forestCharacter.sunCore.w,forestCharacter.medium.x));
 }
 return transmission;
}
`+surface.replace(old,'let sunScale = u.sunDir.w * u.lighting.x * 0.06 * forestCharacterDirect(input.worldPos);');
  if(!cascadedSunShadows)return source;
  return source.replace(createStaticSunShadowLookupWGSL(),createCascadedSunShadowLookupWGSL())
    .replace('inputToFog:mat4x4f, sunCore:vec4f, medium:vec4f,','inputToFog:mat4x4f, sunCore:vec4f, medium:vec4f, nearMatrix:mat4x4f, nearParams:vec4f,')
    .replace('@group(1) @binding(1) var forestCharacterMap:texture_depth_2d;',
      '@group(1) @binding(1) var forestCharacterMap:texture_depth_2d;\n@group(1) @binding(2) var forestCharacterNearMap:texture_depth_2d;')
    .replace('staticSunShadowVisibility(forestCharacterMap,forestCharacter.localToShadow,local,forestCharacter.shadowParams.y)',
      'cascadedSunShadowVisibility(forestCharacterMap,forestCharacterNearMap,forestCharacter.localToShadow,forestCharacter.nearMatrix,local,vec2f(forestCharacter.shadowParams.y,forestCharacter.nearParams.y),true,forestCharacter.nearParams.x>0.5,forestCharacter.nearParams.z,forestCharacter.nearParams.w)');
}
