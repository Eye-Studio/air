const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const rad=Math.PI/180;

/** Shared bounded F64 reference loop. No anchor solve or source ownership.
 * Caller owns source-call accounting, including exceptions from sample().
 */
export function solvePackedReliefRadial({sample,context,center,latitude:phi,longitude:lambda,
  maxIterations=12,tolerance=1e-4}={}){
  if(typeof sample!=='function'||!vector(center)||!vector(context?.cameraPosition)||!vector(context?.bodyCenter)
    ||!Number.isFinite(context.bodyRadius)||context.bodyRadius<1e5||!Number.isFinite(context.cameraHeight)
    ||!(context.bodyRadius+context.cameraHeight>0)||!Number.isFinite(phi)||!Number.isFinite(lambda)
    ||phi< -90||phi>90||lambda< -180||lambda>180||!Number.isSafeInteger(maxIterations)||maxIterations<1||maxIterations>32
    ||!Number.isFinite(tolerance)||tolerance<1e-7||tolerance>1e-3)throw RangeError('Bounded radial reference solve required');
  const p=phi*rad,l=lambda*rad,direction=[Math.cos(p)*Math.sin(l),Math.sin(p),Math.cos(p)*Math.cos(l)];let height=0;
  for(let iteration=1;iteration<=maxIterations;iteration++){
    const position=center.map((v,k)=>v+direction[k]*(context.bodyRadius+height)),result=sample(position,context);
    if(!Number.isFinite(result?.field))throw RangeError('Nonfinite composed surface residual');
    if(Math.abs(result.field)<=tolerance)return Object.freeze({position,field:result.field,iterations:iteration,sampleCalls:iteration});
    height-=result.field;if(!Number.isFinite(height)||Math.abs(height)>1e5)throw RangeError('Unsupported radial surface iterate');
  }
  throw RangeError('Composed terrain vertex did not converge');
}
