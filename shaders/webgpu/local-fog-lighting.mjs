/** Bounded deterministic single scattering; no scene traversal or multiple
 * scattering. Sun attenuation uses the same analytic local extinction field. */
export function createLocalFogLightingWGSL({staticSunShadows=false,preparedView=false}={}){
 if(typeof staticSunShadows!=='boolean')throw TypeError('Explicit fog sunlight shadow capability required');
 if(typeof preparedView!=='boolean')throw TypeError('Explicit prepared fog ray capability required');
 const source=`
fn localFogPhase(mu:f32)->f32{
 let g=0.65;
 return 0.07957747154594767*(1.0-g*g)/pow(max(1.0+g*g-2.0*g*clamp(mu,-1.0,1.0),0.001),1.5);
}
fn localFogAirSun(altitude:f32)->vec3f{
 // Sea-level plane-parallel approximation of the engine's Rayleigh+Mie column.
 let column=8500.0/max(altitude,0.04);
 return exp(-vec3f(10.802e-6,18.558e-6,38.100e-6)*column);
}
fn localFogScatter(o:vec3f,d:vec3f,distance:f32,core:f32,extinction:f32,
 sun:vec3f,intensity:f32,altitude:f32,mu:f32)->vec3f{
 if(!(intensity>0.0)||!(extinction>0.0)){return vec3f(0.0);}
 let tau=localFogOpticalDepth(o,d,distance,core,extinction);
 if(!(tau>0.0)){return vec3f(0.0);}
 // Relative engine irradiance, identical to solarIrradiance in ray-header.js.
 let irradiance=intensity*(0.06*3.141592653589793);
 let air=localFogAirSun(altitude);
 let daylight=smoothstep(-0.10,0.04,altitude);
 // Isotropic one-scatter sky boundary estimate, not an atmosphere LUT.
 let sky=irradiance*(vec3f(1.0)-air)*(0.5/3.141592653589793)*daylight;
 var result=sky*(1.0-exp(-tau));
 if(!(altitude>0.0)){return result;}
 let interval=localFogCrossing(o,d,1.0);
 let begin=max(0.0,interval.x);let end=min(distance,interval.y);
 let beam=air*irradiance*localFogPhase(mu);
 var previous=1.0;
 // Exact view-opacity weights avoid over-brightening thick segments. Only the
 // incident solar transmittance is approximated at eight segment midpoints.
 for(var i=0u;i<8u;i++){
   let a=mix(begin,end,f32(i)/8.0);let b=mix(begin,end,f32(i+1u)/8.0);
   let next=exp(-localFogOpticalDepth(o,d,b,core,extinction));
   let sample=o+d*((a+b)*0.5);
   let sunlight=exp(-localFogOpticalDepth(sample,sun,1.0e7,core,extinction));
   result+=beam*sunlight*max(0.0,previous-next);previous=next;
 }
 return result;
}
`;
 let result=source;
 if(preparedView){
  const replacements=[
   ['sun:vec3f,intensity:f32,altitude:f32,mu:f32)->vec3f{','sun:vec3f,intensity:f32,altitude:f32,mu:f32,viewRay:LocalFogRay)->vec3f{'],
   ['let tau=localFogOpticalDepth(o,d,distance,core,extinction);','let tau=localFogPreparedTotal(viewRay);'],
   ['let interval=localFogCrossing(o,d,1.0);','let interval=viewRay.outer;'],
   ['let next=exp(-localFogOpticalDepth(o,d,b,core,extinction));','let next=exp(-localFogPreparedDepth(viewRay,b));'],
  ];
  for(const [site,replacement]of replacements){
   if(result.split(site).length!==2)throw Error('Fog prepared ray boundary changed');
   result=result.replace(site,replacement);
  }
 }
 if(!staticSunShadows)return result;
 const site='let sunlight=exp(-localFogOpticalDepth(sample,sun,1.0e7,core,extinction));';
 if(result.split(site).length!==2)throw Error('Fog solar source boundary changed');
 return result.replace(site,'let sunlight=exp(-localFogOpticalDepth(sample,sun,1.0e7,core,extinction))*staticSunVisibility(sample);');
}
