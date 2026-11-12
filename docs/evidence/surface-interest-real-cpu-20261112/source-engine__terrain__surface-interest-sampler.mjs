const axes=['x','y','z'];
function vector(value,label){
  if(!value||axes.some(axis=>!Number.isFinite(value[axis])))throw RangeError('Finite '+label+' vector required');
  return {x:value.x,y:value.y,z:value.z};
}
function bodySnapshot(body){
  if(!body||typeof body!=='object')throw TypeError('Body required');
  const center=vector(body.center,'body center'),model=body.geodeticModel||'sphere';
  if(model!=='sphere'&&model!=='wgs84')throw RangeError('Unknown geodetic model');
  // engine/world.js geodeticReference uses center/radius/geodeticModel only.
  // WGS84 axes are fixed constants there, not semiMajorAxis/semiMinorAxis fields.
  if(model==='sphere'&&(!Number.isFinite(body.radius)||body.radius<=0))throw RangeError('Positive body radius required');
  return {...center,radius:body.radius,geodeticModel:body.geodeticModel};
}
function sameBody(a,b){return axes.every(axis=>a[axis]===b[axis])&&Object.is(a.radius,b.radius)&&a.geodeticModel===b.geodeticModel;}

/** IO/residency hint cadence only. Never use cached results for physics/visibility.
 * Provider closures must stay immutable; replace surfaceRayQuery on field changes.
 */
export function createSurfaceInterestSampler({sample,intervalMs=100}={}){
  if(typeof sample!=='function')throw TypeError('Surface interest sample function required');
  if(!Number.isFinite(intervalMs)||intervalMs<=0||intervalMs>1000)throw RangeError('Finite interval in (0,1000] required');
  let previous,lastTime;
  return {
    sample({position,forward,body,surfaceRayQuery,timeMs}={}){
      const p=vector(position,'position'),f=vector(forward,'forward');
      const length=Math.hypot(f.x,f.y,f.z);
      if(!Number.isFinite(length)||length===0)throw RangeError('Nonzero finite direction required');
      const direction={x:f.x/length,y:f.y/length,z:f.z/length};
      const config=bodySnapshot(body);
      if(surfaceRayQuery!==undefined&&typeof surfaceRayQuery!=='function')throw TypeError('Surface ray query must be a function');
      if(!Number.isFinite(timeMs))throw RangeError('Finite timeMs required');
      const reversed=lastTime!==undefined&&timeMs<lastTime;lastTime=timeMs;
      if(previous){
        const distance=Math.hypot(p.x-previous.position.x,p.y-previous.position.y,p.z-previous.position.z);
        const dot=axes.reduce((sum,axis)=>sum+direction[axis]*previous.direction[axis],0);
        const range=previous.result?.distance;
        // Either 1m or 10% of a positive prior range triggers refresh.
        const threshold=Number.isFinite(range)&&range>0?Math.min(1,range*.1):1;
        if(!reversed&&timeMs>=previous.timeMs&&timeMs-previous.timeMs<intervalMs&&distance<threshold&&dot>=.99
          &&sameBody(config,previous.body)&&surfaceRayQuery===previous.query)
          return structuredClone(previous.result);
      }
      // Preserve callback argument values/identity; normalization is cache policy only.
      const result=sample(position,forward,body,surfaceRayQuery);
      const snapshot=structuredClone(result);
      previous={position:p,direction,body:config,query:surfaceRayQuery,timeMs,result:snapshot};
      return result;
    },
  };
}
