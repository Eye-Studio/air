export const SUN_LENS_PASSES=Object.freeze(['output','outputDof','outputResolved','outputResolvedReactive']);
export const sunLensLayoutDescriptor=()=>({entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:16}}]});

/** Optional optical-only group2. Default ray/native source stays unchanged. */
export function createSunLensTransmissionWGSL(source){
 const sites=[
  ['let lensTint = vec3f(1.0, 0.93, 0.78);','let lensTint = vec3f(1.0, 0.93, 0.78) * sunLensTransmission.xyz;'],
  ['vec3f(0.96, 0.97, 1.0) * (streakCore','(vec3f(0.96, 0.97, 1.0) * sunLensTransmission.xyz) * (streakCore'],
 ];
 if(source.includes('sunLensTransmission'))throw Error('Sun lens source already specialized');
 for(const [before,after]of sites){if(source.split(before).length!==2)throw Error('Unreviewed Sun lens energy boundary');source=source.replace(before,after);}
 return '@group(2) @binding(0) var<uniform> sunLensTransmission:vec4f;\n'+source;
}
