import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildAtmosphereShadowMapFixture} from './atmosphere-shadow-map-fixture.mjs';

/** Actual RGB transport/compositor/entry with synthetic fixed primary G-buffer. */
export async function buildSolarHistoryFixture(){
  const base=await buildAtmosphereShadowMapFixture({runtimeInputs:true});
  const scope=vm.createContext({window:{}});
  for(const name of ['wgsl-module-selector','ray-effects-atmos-entry'])
    vm.runInContext(readFileSync(new URL('../../shaders/webgpu/'+name+'.js',import.meta.url),'utf8'),scope);
  const selector=scope.window.EngineWgslModuleSelector;
  const entry=scope.window.EngineShaderChunks.webgpuRay.createRayEffectsAtmosEntryWGSL();
  const stubs=`
@group(1) @binding(0) var gbufHit0:texture_2d<f32>;
@group(1) @binding(1) var fxTemp:texture_storage_2d<rgba16float,read>;
@group(1) @binding(2) var fxColor:texture_storage_2d<rgba16float,write>;
fn proPixelCoord(gid:vec3u)->vec2i{
 u.atmosphereParams=vec4f(0.0,0.0,qaPhysical.atmosphere.y,qaPhysical.atmosphere.x);
 u.atmosphereColor=vec4f(qaPhysical.atmosphere.z);u.sunDirIntensity=qaPhysical.sun;
 return vec2i(gid.xy);
}
fn proScreenUv(pixel:vec2i,dims:vec2u)->vec2f{return vec2f(pixel)/vec2f(dims);}
fn loadPrimaryHit(pixel:vec2i)->Hit{return Hit(qaPhysical.rayDistance.w,0.0,0.0,vec3f(0.0,1.0,0.0),vec3f(1.0));}
fn proCameraRay(uv:vec2f,jitter:vec2f,seed:f32)->vec3f{return qaPhysical.rayDistance.xyz;}
fn waterContains(pos:vec3f)->bool{return false;}
`;
  return {source:base.stageSource+stubs+entry,selector,inputs:base.inputs[0].physicalUniform};
}
