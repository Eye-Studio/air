const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const dot=(a,b)=>a.reduce((sum,v,k)=>sum+v*b[k],0),rad=Math.PI/180;

/** Shared bounded vertex preparation; no triangle or runtime certificate. */
export function createPackedReliefTileSampler({surface,frame,latitude,longitude,maxIterations=12,tolerance=1e-4,maxLocalMeters=65536}={}){
  if(typeof surface?.samplePosition!=='function'||surface.referenceOnly!==true||surface.runtimeAdmitted!==false)
    throw TypeError('Explicit reference surface required');
  if(!vector(frame?.cameraPosition)||!vector(frame?.bodyCenter)||!Number.isFinite(frame.bodyRadius)
    ||frame.bodyRadius<1e5||!Number.isFinite(frame.cameraHeight)||!(frame.bodyRadius+frame.cameraHeight>0))
    throw RangeError('Finite packed terrain frame required');
  const interval=(v,min,max)=>Array.isArray(v)&&v.length===2&&Array.from(v).every(Number.isFinite)&&v[0]<v[1]&&v[0]>=min&&v[1]<=max;
  if(!interval(latitude,-85,85)||!interval(longitude,-180,180)||longitude[1]-longitude[0]>=180)
    throw RangeError('Nonpolar nonwrapping geographic tile required');
  if(!Number.isSafeInteger(maxIterations)||maxIterations<1||maxIterations>32
    ||!Number.isFinite(tolerance)||tolerance<1e-7||tolerance>1e-3
    ||!Number.isFinite(maxLocalMeters)||maxLocalMeters<=0||maxLocalMeters>65536)
    throw RangeError('Bounded vertex work and residual policy required');
  const context=Object.freeze({cameraPosition:Object.freeze(frame.cameraPosition.slice()),bodyCenter:Object.freeze(frame.bodyCenter.slice()),
    bodyRadius:frame.bodyRadius,cameraHeight:frame.cameraHeight});
  const lat=Object.freeze(latitude.slice()),lon=Object.freeze(longitude.slice()),sample=surface.samplePosition.bind(surface);
  const radial=context.cameraPosition.map((v,k)=>v-context.bodyCenter[k]),length=Math.hypot(...radial);
  if(!(length>0&&Number.isFinite(length)))throw RangeError('Nonzero packed camera radial vector required');
  const up=radial.map(v=>v/length),center=context.cameraPosition.map((v,k)=>v-up[k]*(context.bodyRadius+context.cameraHeight));
  let calls=0,maxResidual=0,iterationsUsed=0;
  function solve(phi,lambda){
    const p=phi*rad,l=lambda*rad,direction=[Math.cos(p)*Math.sin(l),Math.sin(p),Math.cos(p)*Math.cos(l)];let height=0;
    for(let iteration=1;iteration<=maxIterations;iteration++){
      const position=center.map((v,k)=>v+direction[k]*(context.bodyRadius+height)),result=sample(position,context);calls++;
      if(!Number.isFinite(result?.field))throw RangeError('Nonfinite composed surface residual');
      if(Math.abs(result.field)<=tolerance){maxResidual=Math.max(maxResidual,Math.abs(result.field));iterationsUsed=Math.max(iterationsUsed,iteration);return position;}
      height-=result.field;if(!Number.isFinite(height)||Math.abs(height)>1e5)throw RangeError('Unsupported radial surface iterate');
    }
    throw RangeError('Composed terrain vertex did not converge');
  }
  const phi=(lat[0]+lat[1])/2*rad,lambda=(lon[0]+lon[1])/2*rad;
  const axes=[[Math.cos(lambda),0,-Math.sin(lambda)],
    [Math.cos(phi)*Math.sin(lambda),Math.sin(phi),Math.cos(phi)*Math.cos(lambda)],
    [Math.sin(phi)*Math.sin(lambda),-Math.cos(phi),Math.sin(phi)*Math.cos(lambda)]];
  const anchor=solve((lat[0]+lat[1])/2,(lon[0]+lon[1])/2);
  const local=position=>{const delta=position.map((v,k)=>v-anchor[k]);return axes.map(axis=>dot(delta,axis));};
  const check=p=>{if(!vector(p)||p.some(v=>Math.abs(v)>maxLocalMeters))throw RangeError('Tile exceeds local geometry extent');};
  return Object.freeze({frame:Object.freeze({anchor:Object.freeze(anchor),axes:Object.freeze(axes.map(Object.freeze))}),latitude:lat,longitude:lon,
    sample(u,v){
      if(![u,v].every(n=>Number.isFinite(n)&&n>=0&&n<=1))throw RangeError('Unit tile parameters required');
      const p=local(solve(lat[1]-(lat[1]-lat[0])*v,lon[0]+(lon[1]-lon[0])*u));check(p);return p;
    },
    residual(p){check(p);const position=anchor.map((v,k)=>v+axes.reduce((sum,a,j)=>sum+a[k]*p[j],0));
      const field=sample(position,context)?.field;calls++;if(!Number.isFinite(field))throw RangeError('Nonfinite triangle interior residual');return field;},
    statistics:()=>Object.freeze({sampleCalls:calls,maxVertexFieldResidualMeters:maxResidual,maxIterationsUsed:iterationsUsed})});
}
