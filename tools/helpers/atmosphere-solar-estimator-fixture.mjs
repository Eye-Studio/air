import {buildAtmosphereShadowMapFixture} from './atmosphere-shadow-map-fixture.mjs';
import {createAtmosphereSolarEstimatorWGSL} from '../../shaders/webgpu/atmosphere-solar-estimator.mjs';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

/** Actual RGB/sunless quadrature with synthetic fixed visibility bands.
 * No world visibility, temporal image or speed qualification. */
export async function buildSolarEstimatorFixture(){
  const base=await buildAtmosphereShadowMapFixture({runtimeInputs:true});
  const scope=vm.createContext({window:{}});
  vm.runInContext(await readFile('shaders/webgpu/wgsl-module-selector.js','utf8'),scope);
  const selector=scope.window.EngineWgslModuleSelector;
  const old='fn intersectGravityBody(ro:vec3f,rd:vec3f)->f32{return select(-1.0,10.0,qaGeometryBlocked);}';
  if(base.stageSource.split(old).length!==2)throw Error('Synthetic visibility fixture drift');
  const declaration=`
struct QaCase {data:vec4u,}
@group(0) @binding(0) var<uniform> qaCase:QaCase;
var<private> qaQueries:u32;
`;
  const canonical=base.stageSource.replace(old,`fn intersectGravityBody(ro:vec3f,rd:vec3f)->f32{
 qaQueries++;let band=u32(clamp(floor((ro.x-qaPhysical.camera.x)/qaPhysical.rayDistance.w*12.0),0.0,11.0));
 return select(-1.0,10.0,(qaCase.data.x&(1u<<band))!=0u);
}`)+declaration;
  const transformed=createAtmosphereSolarEstimatorWGSL(canonical,selector);
  const entry=`
@group(1) @binding(0) var<storage,read_write> output:array<vec4u>;
@compute @workgroup_size(1) fn qaSolarEstimatorMain(){
 u.atmosphereParams=vec4f(0.0,0.0,qaPhysical.atmosphere.y,qaPhysical.atmosphere.x);
 u.atmosphereColor=vec4f(qaPhysical.atmosphere.z);u.sunDirIntensity=qaPhysical.sun;
 qaQueries=0u;let reference=integrateAtmosphereSegment(qaPhysical.rayDistance.xyz,qaPhysical.rayDistance.w,false);
 output[0]=bitcast<vec4u>(vec4f(reference.scatter,0.0));
 output[1]=bitcast<vec4u>(vec4f(reference.transmission,0.0));output[2]=vec4u(qaQueries,0u,0u,0u);
 for(var phase=0u;phase<13u;phase++){
   qaQueries=0u;let estimate=integrateAtmosphereSolarStratum(qaPhysical.rayDistance.xyz,qaPhysical.rayDistance.w,phase);
   output[3u+phase*3u]=bitcast<vec4u>(vec4f(estimate.value.scatter,0.0));
   output[4u+phase*3u]=bitcast<vec4u>(vec4f(estimate.value.transmission,0.0));
   output[5u+phase*3u]=vec4u(qaQueries,select(0u,1u,estimate.phaseValid),phase,0x534f4c52u);
 }
}
`;
  return {code:selector.selectStageModuleSource(transformed+entry,'qaSolarEstimatorMain'),
    stageSource:transformed,selector,
    inputs:base.inputs[0].physicalUniform,resultBytes:42*16,
    scope:'All12fixed phases of actual runtime quadrature, not stochastic distribution/history/world or performance proof'};
}
