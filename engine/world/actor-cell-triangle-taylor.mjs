import * as f from './f64-reference-interval.mjs';
import {createActorTriangleReferenceKernel,constant,flags,unknown,freezeJet,snapshotTriangleInput}
  from './actor-triangle-reference-kernel.mjs';

const p=x=>f.interval(x,x),magnitude=x=>Math.max(Math.abs(x.min),Math.abs(x.max));

/** Exact-real triangle Hessian bound; no JS/WGSL or runtime admission. */
export function createActorCellTriangleTaylor(packet){
  const kernel=createActorTriangleReferenceKernel(packet);
  return Object.freeze({...flags,assess(input={}){
    const args=snapshotTriangleInput(input);
    if(!args)return unknown('Only triangle/radial metadata accepted');
    const enclosure=kernel.admit(args);
    if(enclosure.status!=='bounded')return unknown(enclosure.reason);
    try{
      const result=kernel.graph(kernel.position(args,enclosure.aabb),args,enclosure.cell);
      const vertices=Object.freeze(args.vertices.map(v=>kernel.graph(v.map(constant),args,enclosure.cell).v));
      // Taylor about each interior point, averaged over barycentric vertices:
      // linear terms cancel. Var(U),Var(V)<=1/4, E|dU*dV|<=1/4.
      // Thus deviation <= Muu/8 + Mvv/8 + Muv/4 (outward arithmetic).
      const error=f.add(f.add(f.div(p(magnitude(result.h[0])),p(8)),f.div(p(magnitude(result.h[2])),p(8))),
        f.div(p(magnitude(result.h[1])),p(4))).max;
      const vertexHull=f.interval(Math.min(...vertices.map(v=>v.min)),Math.max(...vertices.map(v=>v.max)));
      const residual=f.add(vertexHull,f.interval(-error,error));
      return Object.freeze({status:'bounded',...flags,cell:enclosure.cell,coordinates:enclosure.coordinates,
        derivatives:freezeJet(result),vertexFields:vertices,interpolationDeviationUpper: error,residual,
        scope:'Real-reference Hessian/Taylor field range only; not a mesh approximation or runtime certificate'});
    }catch(error){if(!(error instanceof RangeError))throw error;return unknown(error.message);}
  }});
}
