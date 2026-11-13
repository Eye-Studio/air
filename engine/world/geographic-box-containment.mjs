const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);

/** F64 reference for a body-relative volume, NOT rounded WGSL certification.
 * Restricted to the positive-Z chart; seams/poles/uncertainty fail closed. */
export function geographicBoxContained({min,max,latitude,longitude}={}){
  const unknown=()=>Object.freeze({contained:false,sourceCoverageCertified:false,gpuCertified:false});
  if(!vector(min)||!vector(max)||min.some((v,k)=>v>max[k])
    ||![latitude,longitude].every(v=>Array.isArray(v)&&v.length===2&&Array.from(v).every(Number.isFinite))
    ||!(latitude[0]<latitude[1]&&latitude[0]>-89&&latitude[1]<89)
    ||!(longitude[0]<longitude[1]&&longitude[0]>-89&&longitude[1]<89))return unknown();
  const guard=256*Number.EPSILON*Math.max(1,...min.map(Math.abs),...max.map(Math.abs));
  const lo=min.map(v=>v-guard),hi=max.map(v=>v+guard);
  if(!(lo[2]>guard))return unknown();
  const quotient=(a,b)=>{
    const values=[a[0]/b[0],a[0]/b[1],a[1]/b[0],a[1]/b[1]];
    return [Math.min(...values),Math.max(...values)];
  };
  const xNear=lo[0]<=0&&hi[0]>=0?0:Math.min(Math.abs(lo[0]),Math.abs(hi[0]));
  const horizontal=[Math.hypot(xNear,lo[2]),Math.hypot(Math.max(Math.abs(lo[0]),Math.abs(hi[0])),hi[2])];
  if(!(horizontal[0]>guard))return unknown();
  const lon=quotient([lo[0],hi[0]],[lo[2],hi[2]]).map(v=>Math.atan(v)*180/Math.PI);
  const lat=quotient([lo[1],hi[1]],horizontal).map(v=>Math.atan(v)*180/Math.PI);
  const angularGuard=1e-9;
  const contained=lat[0]>latitude[0]+angularGuard&&lat[1]<latitude[1]-angularGuard
    &&lon[0]>longitude[0]+angularGuard&&lon[1]<longitude[1]-angularGuard;
  return Object.freeze({contained,latitude:Object.freeze(lat),longitude:Object.freeze(lon),
    sourceCoverageCertified:false,gpuCertified:false,
    scope:'F64 supplied body-relative box containment only; no source or GPU rounding proof'});
}
