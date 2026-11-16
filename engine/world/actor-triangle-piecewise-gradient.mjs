import * as f from './f64-reference-interval.mjs';
import {createActorTriangleReferenceKernel,constant,flags,unknown,snapshotTriangleInput}
  from './actor-triangle-reference-kernel.mjs';

const p=x=>f.interval(x,x);
const hull=values=>f.interval(Math.min(...values.map(x=>x.min)),Math.max(...values.map(x=>x.max)));

/** C0 piecewise-bilinear exact-real field; no Hessian across source-cell jumps.
 * All enumerated closed cells include one-sided limits. The rectangle can
 * contain extra cells; no subdivision, field sampling or runtime admission.
 */
export function createActorTrianglePiecewiseGradient(packet,{maxCells=16}={}){
  if(!Number.isInteger(maxCells)||maxCells<1||maxCells>16)throw RangeError('Cell budget must be integer 1..16');
  const kernel=createActorTriangleReferenceKernel(packet);
  return Object.freeze({...flags,maxCells,assess(input={}){
    const args=snapshotTriangleInput(input);
    if(!args)return unknown('Only triangle/radial metadata accepted');
    const enclosure=kernel.admit(args,{singleCell:false});
    if(enclosure.status!=='bounded')return unknown(enclosure.reason);
    const r=enclosure.cellRange,count=(r.x1-r.x0)*(r.y1-r.y0);
    if(!Number.isSafeInteger(count)||count<1||count>maxCells)return unknown('Piecewise derivative cell budget');
    try{
      const position=kernel.position(args,enclosure.aabb),cells=[];
      for(let y=r.y0;y<r.y1;y++)for(let x=r.x0;x<r.x1;x++){
        const result=kernel.graph(position,args,{x,y},true);
        cells.push(Object.freeze({x,y,u:result.g[0],v:result.g[1]}));
      }
      const gu=hull(cells.map(c=>c.u)),gv=hull(cells.map(c=>c.v));
      // Evaluate vertices with the SAME graph, including all possible adjacent
      // cells of their outward coordinate enclosure, not sampled scalar values.
      const vertexFields=[];
      for(const vertex of args.vertices){
        const pointArgs={...args,vertices:[vertex,vertex,vertex]};
        const point=kernel.admit(pointArgs,{singleCell:false});
        if(point.status!=='bounded')return unknown('Vertex graph domain: '+point.reason);
        const pr=point.cellRange;
        if(pr.x0<r.x0||pr.x1>r.x1||pr.y0<r.y0||pr.y1>r.y1)return unknown('Vertex cell coverage not enclosed');
        const values=[];
        for(let y=pr.y0;y<pr.y1;y++)for(let x=pr.x0;x<pr.x1;x++)
          values.push(kernel.graph(vertex.map(constant),args,{x,y},true).v);
        vertexFields.push(hull(values));
      }
      // Along t*(u,v), F-F0 = integral(u*Fu+v*Fv). On the parameter
      // simplex u,v>=0,u+v<=1, the union is hull(0,Gu,Gv).
      const meanValueResidual=f.add(vertexFields[0],hull([p(0),gu,gv]));
      // Subtract an affine gradient midpoint (no numerical midpoint needed).
      // Its interpolation error cancels. Each centered derivative is bounded
      // by width(G)/2; E|delta U|,E|delta V|<=1/2 for barycentric vertices.
      // Thus interpolation deviation <= (width(Gu)+width(Gv))/4, even C0.
      const widthU=f.sub(p(gu.max),p(gu.min)),widthV=f.sub(p(gv.max),p(gv.min));
      const error=f.div(f.add(widthU,widthV),p(4)).max;
      const interpolationResidual=f.add(hull(vertexFields),f.interval(-error,error));
      const lo=Math.max(meanValueResidual.min,interpolationResidual.min);
      const hi=Math.min(meanValueResidual.max,interpolationResidual.max);
      if(lo>hi)return unknown('Independent field ranges do not overlap');
      return Object.freeze({status:'bounded',...flags,cellCount:count,cells:Object.freeze(cells),
        coordinates:enclosure.coordinates,cellRange:r,gradient:Object.freeze({u:gu,v:gv}),
        vertexFields:Object.freeze(vertexFields),meanValueResidual,interpolationResidual,
        interpolationDeviationUpper:error,residual:f.interval(lo,hi),scalarSourceQueries:0,
        scope:'Real-reference C0 gradient/field enclosure only; no mesh, JS/WGSL, root or runtime certificate'});
    }catch(error){if(!(error instanceof RangeError))throw error;return unknown(error.message);}
  }});
}
