import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildDirectSkyWavefrontFixture() {
  const {ray,manifest,builder,window}=await loadRayTransport('direct');
  const params={maxSpheres:1,worldGeometry:true,primaryWater:false,pruneStageFunctions:false};
  const substitutes={
    uResolution:'fn uResolution()->vec2f{return u.resolution.xy;}',
    uEyeOffsetX:'fn uEyeOffsetX()->f32{return u.resolution.z;}',
    uCamPos:'fn uCamPos()->vec3f{return u.camera.xyz;}',
    uBodyCenter:'fn uBodyCenter()->vec3f{return vec3f(0.0,-6371000.0,0.0);}',
    uCameraHeight:'fn uCameraHeight()->f32{return u.camera.w;}',
    uGravityBodyRadius:'fn uGravityBodyRadius()->f32{return 6371000.0;}',
    uSkyRotation:'fn uSkyRotation()->f32{return 0.0;}',
    uAperture:'fn uAperture()->f32{return .4;}',
    uGlowStrength:'fn uGlowStrength()->f32{return .6;}',
    proScreenUv:'fn proScreenUv(p:vec2i,d:vec2u)->vec2f{return (vec2f(p)-vec2f(uEyeOffsetX(),0.0)-uResolution()*.5)/uResolution().y;}',
    proCameraRay:'fn proCameraRay(p:vec2f,l:vec2f,d:f32)->vec3f{return normalize(vec3f(p.x,p.y*.5+.4,1.0));}',
    sunVisibilityFromCamera:'fn sunVisibilityFromCamera(d:vec3f)->f32{return u.visibility.x;}',
    sunVisibilityFromScene:'fn sunVisibilityFromScene(d:vec3f)->f32{return u.visibility.y;}',
    sunInCameraFrame:'fn sunInCameraFrame(d:vec3f)->f32{return 1.0;}',
    intersectGravityBody:'fn intersectGravityBody(p:vec3f,d:vec3f)->f32{return select(-1.0,u.params.y,d.y<.3 && u.params.y>0.0);}',
    gravityBodyOccluded:'fn gravityBodyOccluded(p:vec3f,d:vec3f)->bool{return u.params.z>.5 && p.x>0.0;}',
    intersectGravityBodyShellRange:'fn intersectGravityBodyShellRange(p:vec3f,d:vec3f,r:f32)->vec2f{return vec2f(-100.0,u.params.x*(1.0+abs(d.y)));}',
    getStarField:'fn getStarField(d:vec3f)->vec3f{return abs(d)*vec3f(.001,.002,.003);}',
    orbitalRingSkyGlow:'fn orbitalRingSkyGlow(d:vec3f,p:vec3f)->vec3f{return abs(d)*.001;}',
    integrateClouds:'fn integrateClouds(d:vec3f,t:f32)->vec4f{return vec4f(.04,.03,.02,.2);}',
    attenuatePrimaryWater:'fn attenuatePrimaryWater(p:vec3f,h:Hit,c:vec3f)->vec3f{return c;}',
    shadeLocalInternal:'fn shadeLocalInternal(p:vec3f,d:vec3f,h:Hit,a:f32,b:f32)->vec3f{return h.color*.3;}',
    shadeSolarVisibility:'fn shadeSolarVisibility(p:vec3f,d:vec3f,h:Hit,a:f32)->f32{return .4;}',
    shadeSolarInternal:'fn shadeSolarInternal(p:vec3f,d:vec3f,h:Hit,a:f32,b:f32,c:vec3f,v:f32)->vec3f{return c+h.color*v*.2;}',
  };
  const simplify=(source,cloudTransport)=>{
    for(const [name,body]of Object.entries(substitutes))if(new RegExp('\\bfn\\s+'+name+'\\(').test(source)){
      const before=builder.functionRange(source,name).text;
      source=source.replace(before,name==='integrateClouds'&&!cloudTransport
        ? 'fn integrateClouds(d:vec3f,t:f32)->vec4f{return vec4f(0.0);}' : body);
    }
    const binding='@group(0) @binding(0) var<uniform> u: FrameUniforms;';
    if(source.split(binding).length!==2)throw Error('Fixture frame declaration drift');
    source=source.replace(binding,`struct SkyFixtureFrame {sunDirIntensity:vec4f,atmosphereParams:vec4f,atmosphereColor:vec4f,params:vec4f,resolution:vec4f,visibility:vec4f,camera:vec4f}
@group(0) @binding(0) var<uniform> u: SkyFixtureFrame;`);
    return window.EngineWgslModuleSelector.selectStageModuleSource(source,'directMain');
  };
  const banks=[false,true].map(cloudTransport=>{
    const baseline=manifest.buildDirectTransportWGSL(ray,{...params,cloudTransport});
    const candidate=manifest.buildDirectTransportWGSL(ray,{...params,cloudTransport,skyWavefront:true});
    return {cloudTransport,baseline:{stride:16,stages:manifest.DIRECT_TRANSPORT_STAGES,shaders:Object.values(baseline.files).map(s=>simplify(s,cloudTransport))},
      candidate:{stride:128,stages:manifest.getDirectTransportStages({...params,skyWavefront:true}),shaders:Object.values(candidate.files).map(s=>simplify(s,cloudTransport))}};
  });
  return {banks,scope:'Actual generated entries and canonical clear-air/sky math; deterministic external geometry/lighting, not full terrain or FPS acceptance.'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  if(!process.argv[2])throw Error('Fresh output path required');
  writeFileSync(process.argv[2],JSON.stringify(await buildDirectSkyWavefrontFixture()),{flag:'wx'});
}
