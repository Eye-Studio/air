import {canonicalVirtualRayIntervals} from './canonical-virtual-ray-interval.mjs';

const NORMAL=2**-126;
const unknown=reason=>Object.freeze({status:'unknown',reason,gpuCertified:false,clearanceCertified:false});

/** CPU proposal only, tied to the canonical virtual-ray operation model.
 * Half of an estimated raw-axis crossing is NOT an enclosure or skip authority.
 * The caller MUST admit the proposed segment with the existing canonical
 * composed-field query; normalization/rounding/domain failures can still occur.
 */
export function proposeParentNormalPrefix(args={}){
  const {t0,t1}=args;
  // Validate the ORIGINAL interval before replacing its end with the start.
  if(![t0,t1].every(Number.isFinite)||t0<0||t1<t0||t1>1e7)
    throw RangeError('Finite ordered original prefix interval in 0..1e7 required');
  let start;
  try{start=canonicalVirtualRayIntervals({...args,t1:t0});}
  catch(error){if(error instanceof RangeError)return unknown(error.message);throw error;}
  if(!start.slice(0,2).every(b=>b.min>=NORMAL||b.max<=-NORMAL)||start[2].min<NORMAL)
    return unknown('Initial parent axes require fixed normal X/Y and positive normal Z');
  let crossingSpan=Infinity,axis=null;
  for(let i=0;i<3;i++){
    const b=start[i],direction=args.direction[i];
    const span=b.min>=NORMAL&&direction<0?b.min/-direction
      :b.max<=-NORMAL&&direction>0?-b.max/direction:Infinity;
    if(Number.isFinite(span)&&span>0&&span<crossingSpan){crossingSpan=span;axis=['x','y','z'][i];}
  }
  if(axis===null)return unknown('No finite positive parent-axis crossing estimate');
  const end=Math.min(t1,t0+crossingSpan*.5);
  if(!(end>t0))return unknown('Parent prefix interval is unsplittable');
  return Object.freeze({status:'proposed',t0,t1:end,axis,crossingSpan,
    startBounds:Object.freeze(start.map(b=>Object.freeze({min:b.min,max:b.max}))),
    gpuCertified:false,clearanceCertified:false});
}
