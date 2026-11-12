/** Exact96B identity, not a hash. Epoch also owns matching immutable world/view
 * uniforms and sidecars. Same input under another generation must change epoch.
 */
export const reliefWorkIdentityWgsl=`
struct AirQueueIdentity { words:array<vec4u,6>, }
fn airQueueIdentity(ro:vec3f,ray:u32,rd:vec4f,time:vec2f,depth:u32,epoch:u32,bases:vec4u,s0:vec4f,s1:vec4f)->AirQueueIdentity {
  return AirQueueIdentity(array<vec4u,6>(vec4u(bitcast<vec3u>(ro),ray),bitcast<vec4u>(rd),vec4u(bitcast<vec2u>(time),depth,epoch),bases,bitcast<vec4u>(s0),bitcast<vec4u>(s1)));
}
`;
export function withReliefWorkIdentity(source){
  if(typeof source!=='string'||source.includes('AirQueueIdentity')||source.includes('queueTags'))throw new Error('Work identity source already transformed or colliding');
  const replace=(from,to)=>{if(source.split(from).length!==2)throw new Error('Work identity anchor drift');source=source.replace(from,to);};
  replace('@group(0) @binding(6) var<uniform> queuePolicy:QueuePolicy;','@group(0) @binding(6) var<uniform> queuePolicy:QueuePolicy;\n@group(0) @binding(7) var<storage,read> queueTags:array<AirQueueIdentity>;');
  replace('||queueInput.count>arrayLength(&queueWork)','||queueInput.count>arrayLength(&queueWork)||queueInput.count>arrayLength(&queueTags)');
  replace('let work=queueWork[i];',`let identity=airQueueIdentity(c.ro,c.ray,c.rd,c.time,c.depth,c.epoch,c.bases,c.samples0,c.samples1);
  for(var k=0u;k<6u;k++){if(any(identity.words[k]!=queueTags[i].words[k])){queueUnknown(ray);return;}}
  let work=queueWork[i];`);
  return reliefWorkIdentityWgsl+'\n'+source;
}
