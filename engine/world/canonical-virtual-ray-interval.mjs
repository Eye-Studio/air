import * as f from './f32-coordinate-interval.mjs';
const point=v=>f.interval(v,v);
const finiteF32=v=>Number.isFinite(v)&&Math.fround(v)===v;
const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(finiteF32);

/** Existing coordinate-operation model, not arbitrary compiler certification. */
export function normalizeCoordinateIntervals(value){
  const squared=f.dot3(value,value);
  const length=f.sqrt(f.interval(Math.max(0,squared.min),Math.max(0,squared.max)));
  return value.map(component=>f.div(component,length));
}

/** Entire unnormalized globalReliefDirection virtual vector over a supplied
 * finite ray segment. Caller owns shell t0/t1 and optical-origin bias enclosure.
 * Normalization uses the inherited vector/length primitive operation model.
 * No source support, transcendental, generation or GPU certificate follows. */
export function canonicalVirtualRayIntervals({cameraPosition,bodyCenter,bodyRadius,cameraHeight,
  origin,direction,t0,t1}={}){
  if(![cameraPosition,bodyCenter,origin,direction].every(vector)
    ||!finiteF32(bodyRadius)||bodyRadius<1e5||bodyRadius>1e8
    ||!finiteF32(cameraHeight)||cameraHeight < -12000||cameraHeight>1e7
    ||![t0,t1].every(Number.isFinite)||t0<0||t1<t0||t1>1e7)
    throw RangeError('Actual F32 virtual camera/ray and ordered segment required');
  const up=normalizeCoordinateIntervals(cameraPosition.map((v,i)=>f.sub(point(v),point(bodyCenter[i]))));
  const t=f.interval(t0,t1),radiusHeight=f.add(point(bodyRadius),point(cameraHeight));
  const position=origin.map((v,i)=>f.add(point(v),f.mul(point(direction[i]),t)));
  const d=position.map((v,i)=>f.sub(v,point(cameraPosition[i])));
  return Object.freeze(up.map((v,i)=>f.add(f.mul(v,radiusHeight),d[i])));
}
