export function readPrimarySkyViewRhiMode(env){
  const flag=name=>{
    if(env[name]!==undefined&&!['0','1'].includes(env[name]))throw Error('Invalid '+name);
    return env[name]==='1';
  };
  const enabled=flag('AIR_PRIMARY_SKY_VIEW_RHI'),pair=flag('AIR_PRIMARY_SKY_VIEW_PAIR_RHI');
  if(pair&&!enabled)throw Error('Paired route requires primary sky view RHI');
  const cameraResidency=flag('AIR_ROCKET_CAMERA_RESIDENCY');
  if(enabled){
    const allowed=new Set(['AIR_PRIMARY_SKY_VIEW_RHI','AIR_PRIMARY_SKY_VIEW_PAIR_RHI','AIR_PIPELINE_TIMING',
      ...(pair?['AIR_ROCKET_CAMERA_RESIDENCY']:[])]);
    for(const[name,value]of Object.entries(env))if(name.startsWith('AIR_')&&value==='1'&&!allowed.has(name))
      throw Error('Primary sky view RHI requires an isolated route: '+name);
  }
  return Object.freeze({enabled,pair,cameraResidency});
}
