/** Separate QA admission: never combine memo with old budget/source experiments. */
export function readPointStatsMemoRhiRequest(env) {
  const key='AIR_ROCKET_POINT_STATS_MEMO';
  if(env[key]!==undefined&&!['0','1'].includes(env[key]))throw Error('Strict point statistics memo RHI flag');
  if(env[key]!=='1')return false;
  const required=[key,'AIR_ROCKET_ATMOSPHERE_FRAME_PAIR','AIR_ROCKET_UI_LIGHTING',
    'AIR_ROCKET_CAMERA_RESIDENCY','AIR_ROCKET_NEAR_GROUND','AIR_ROCKET_VIEW_SWEEP','AIR_ROCKET_SUN_SWEEP'];
  if(required.some(name=>env[name]!=='1'))throw Error('Memo RHI requires isolated twelve-state complete-frame protocol');
  for(const [name,value]of Object.entries(env)) {
    if(/^(AIR_ROCKET_|AIR_ATMOSPHERE_|AIR_LOCAL_EMITTER_)/.test(name)&&!required.includes(name)&&value!==undefined&&value!=='0')
      throw Error('Memo RHI excludes unrelated mode: '+name);
  }
  return true;
}
