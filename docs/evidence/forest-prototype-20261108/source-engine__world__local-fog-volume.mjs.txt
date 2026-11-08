const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const vector=(v,name)=>{
  if(!Array.isArray(v)||v.length!==3||!Array.from(v).every(Number.isFinite))throw TypeError(`${name}: finite vec3 required`);
  return Object.freeze([...v]);
};

/** Additional local medium, not a replacement for planetary atmosphere.
 * Metres and inverse metres; density is constant in the core and smooth across
 * an ellipsoidal boundary. Host subtracts F64 centre before GPU conversion. */
export function createLocalFogVolume({center=[0,0,0],axes=[[1,0,0],[0,1,0],[0,0,1]],radii=[250,40,250],coreRadius=.7,
  visibilityMeters=100,visibilityTransmission=.01}={}){
  center=vector(center,'center');radii=vector(radii,'radii');
  if(!radii.every(v=>v>0&&v<=1e6)||!Number.isFinite(coreRadius)||coreRadius<0||!(Math.fround(coreRadius)<1))
    throw RangeError('Positive bounded radii and coreRadius in [0,1) required');
  if(!Array.isArray(axes)||axes.length!==3)throw TypeError('Three orthonormal axes required');
  axes=Object.freeze(Array.from(axes,a=>vector(a,'axis')));
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)if(Math.abs(dot(axes[i],axes[j])-(i===j?1:0))>1e-8)
    throw RangeError('Orthonormal fog axes required');
  if(!Number.isFinite(visibilityMeters)||!Number.isFinite(visibilityTransmission)||!(visibilityMeters>0&&visibilityMeters<=1e6)||!(visibilityTransmission>0&&visibilityTransmission<1))
    throw RangeError('Finite visibility distance and transmission in (0,1) required');
  const extinction=-Math.log(visibilityTransmission)/visibilityMeters;
  return Object.freeze({kind:'local-fog-ellipsoid-v1',center,axes,radii,coreRadius,extinction,visibilityMeters,visibilityTransmission});
}

export function fogRayLocal(volume,origin,direction){
  origin=vector(origin,'origin');direction=vector(direction,'direction');
  if(Math.abs(dot(direction,direction)-1)>1e-8)throw RangeError('Unit ray direction required');
  const offset=origin.map((v,i)=>v-volume.center[i]);
  return {origin:volume.axes.map((axis,i)=>dot(offset,axis)/volume.radii[i]),
    direction:volume.axes.map((axis,i)=>dot(direction,axis)/volume.radii[i])};
}

export function localFogDensity(radiusSquared,coreRadius){
  if(!Number.isFinite(radiusSquared)||radiusSquared<0||!Number.isFinite(coreRadius)||coreRadius<0||coreRadius>=1)
    throw RangeError('Finite nonnegative squared radius and coreRadius required');
  const u=Math.min(1,Math.max(0,(radiusSquared-coreRadius*coreRadius)/(1-coreRadius*coreRadius)));
  return 1-u*u*(3-2*u);
}

function interval(o,d,radius){
  const a=dot(d,d),b=dot(o,d),c=dot(o,o)-radius*radius;
  if(!(a>0))return null;
  // Closest-approach form avoids subtracting b*b and a*c for long rays.
  const middle=-b/a,closest=o.map((v,i)=>v+d[i]*middle),inside=radius*radius-dot(closest,closest);
  if(!(inside>0))return null;
  const half=Math.sqrt(inside/a);return [middle-half,middle+half];
}

/** Four-node Gauss integration is exact in real arithmetic for the cubic
 * smoothstep of squared radius (degree six along a ray). Split at core/outer
 * crossings before integration. No stochastic samples or distance ray march. */
export function localFogOpticalDepth(volume,origin,direction,distance){
  if(!Number.isFinite(distance)||distance<0||distance>1e9)throw RangeError('Bounded ray distance required');
  const ray=fogRayLocal(volume,origin,direction),outer=interval(ray.origin,ray.direction,1);
  if(!outer||distance===0)return 0;
  const begin=Math.max(0,outer[0]),end=Math.min(distance,outer[1]);if(!(end>begin))return 0;
  const cuts=[begin,end],core=interval(ray.origin,ray.direction,volume.coreRadius);
  if(core)for(const t of core)if(t>begin&&t<end)cuts.push(t);
  cuts.sort((a,b)=>a-b);
  const nodes=[-.8611363115940526,-.3399810435848563,.3399810435848563,.8611363115940526];
  const weights=[.3478548451374538,.6521451548625461,.6521451548625461,.3478548451374538];
  let integral=0;
  for(let i=1;i<cuts.length;i++){
    const half=(cuts[i]-cuts[i-1])*.5,middle=cuts[i-1]+half;
    for(let k=0;k<4;k++){
      const t=middle+half*nodes[k],p=ray.origin.map((v,c)=>v+ray.direction[c]*t);
      integral+=half*weights[k]*localFogDensity(dot(p,p),volume.coreRadius);
    }
  }
  return Math.max(0,integral*volume.extinction);
}

export const localFogTransmittance=(volume,origin,direction,distance)=>Math.exp(-localFogOpticalDepth(volume,origin,direction,distance));
