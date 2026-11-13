const vector=(v,name)=>{
  if(!Array.isArray(v)||v.length!==3||!Array.from(v).every(Number.isFinite))throw TypeError('Finite '+name+' vec3 required');
  return v.slice();
};

/** F64 preparation bound, NOT a GPU coverage/height-source certificate.
 * Center is already body-relative; offsets stay local metres. The caller's
 * maximumHeight must enclose ALL relevant casters, not merely the base DEM. */
export function planSolarCasterReach({center,radius,bodyRadius,maximumHeight,sunDirection}={}){
  center=vector(center,'body-relative receiver center');sunDirection=vector(sunDirection,'Sun direction');
  if(!Number.isFinite(radius)||radius<0||radius>1e6||!Number.isFinite(bodyRadius)||bodyRadius<1
    ||bodyRadius>1e10||!Number.isFinite(maximumHeight)||Math.abs(maximumHeight)>bodyRadius*.5)
    throw RangeError('Bounded receiver sphere and outer caster radius required');
  // Scale first: hypot of subnormal components can round to a non-unit divisor.
  const scale=Math.max(...sunDirection.map(Math.abs));
  const scaled=scale>0?sunDirection.map(v=>v/scale):[0,0,0];
  const outer=bodyRadius+maximumHeight,length=Math.hypot(...scaled),distance=Math.hypot(...center);
  if(!(length>0)||!Number.isFinite(length)||!(distance>radius)||distance>bodyRadius*4)
    throw RangeError('Exterior finite receiver and nonzero Sun required');
  const sun=scaled.map(v=>v/length),along=center.reduce((s,v,k)=>s+v*sun[k],0);
  const tangent=Math.hypot(...center.map((v,k)=>v-along*sun[k]));
  // Reserve host arithmetic slack before using a strict outward admission.
  const guard=64*Number.EPSILON*Math.max(1,distance,outer,radius);
  const unknown=()=>Object.freeze({admitted:false,reason:'receiver-domain-not-strictly-outward',
    sourceCoverageCertified:false,gpuCoverageCertified:false});
  if(!(along-radius>guard))return unknown();
  let reach=0;
  if(!(distance-radius>outer+guard)){
    const nearestTangent=Math.max(0,tangent-radius-guard);
    if(nearestTangent<=outer+guard){
      const shell=outer+guard;
      const root=Math.sqrt(Math.max(0,(shell-nearestTangent)*(shell+nearestTangent)));
      reach=Math.max(0,root-along+radius+guard);
    }
  }
  const min=sun.map(v=>Math.min(0,v*reach)-radius-guard);
  const max=sun.map(v=>Math.max(0,v*reach)+radius+guard);
  return Object.freeze({admitted:true,maximumDistanceMeters:reach,arithmeticGuardMeters:guard,
    offsetBounds:Object.freeze({min:Object.freeze(min),max:Object.freeze(max)}),
    sourceCoverageCertified:false,gpuCoverageCertified:false,
    scope:'Required local caster reach under supplied radial envelope; not proof mesh/source coverage'});
}
