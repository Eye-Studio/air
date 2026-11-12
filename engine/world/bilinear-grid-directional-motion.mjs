import * as f from './f64-reference-interval.mjs';
import {boundBilinearGridDerivatives} from './bilinear-grid-derivative-envelope.mjs';
const p=x=>f.interval(x,x);

/** Piecewise bilinear directional rate over actual coordinate subrectangles.
 * Cell-edge derivatives are one-sided, not a normal continuity certificate.
 */
export function boundBilinearGridDirectionalMotion({grid,x,y,xSpeed,ySpeed,maxCells=64}={}){
  x=f.interval(x?.min,x?.max);y=f.interval(y?.min,y?.max);
  xSpeed=f.interval(xSpeed?.min,xSpeed?.max);ySpeed=f.interval(ySpeed?.min,ySpeed?.max);
  const texels={x0:Math.floor(x.min),x1:Math.floor(x.max)+2,y0:Math.floor(y.min),y1:Math.floor(y.max)+2};
  const admitted=boundBilinearGridDerivatives({grid,texels,maxCells});
  if(admitted.status!=='bounded')return admitted;
  const cache=new Map();
  const at=(cx,cy)=>{
    const key=cx+'/'+cy;
    if(!cache.has(key)){
      const r=grid.query({x0:cx,x1:cx+1,y0:cy,y1:cy+1});
      if(!Number.isFinite(r.min)||r.min!==r.max)throw RangeError('Exact grid corner required');
      cache.set(key,p(r.min));
    }
    return cache.get(key);
  };
  let min=Infinity,max=-Infinity,valueMin=Infinity,valueMax=-Infinity;
  for(let cy=texels.y0;cy<texels.y1-1;cy++)for(let cx=texels.x0;cx<texels.x1-1;cx++){
    const fx=f.sub(x,p(cx)),fy=f.sub(y,p(cy));
    const u=f.interval(Math.max(0,fx.min),Math.min(1,fx.max));
    const v=f.interval(Math.max(0,fy.min),Math.min(1,fy.max));
    const a=at(cx,cy),b=at(cx+1,cy),c=at(cx,cy+1),d=at(cx+1,cy+1);
    const dx=f.sub(b,a),dy=f.sub(c,a),cross=f.sub(f.sub(d,c),dx);
    const rate=f.add(f.mul(f.add(dx,f.mul(cross,v)),xSpeed),f.mul(f.add(dy,f.mul(cross,u)),ySpeed));
    const value=f.add(a,f.add(f.mul(dx,u),f.add(f.mul(dy,v),f.mul(cross,f.mul(u,v)))));
    min=Math.min(min,rate.min);max=Math.max(max,rate.max);
    valueMin=Math.min(valueMin,value.min);valueMax=Math.max(valueMax,value.max);
  }
  return Object.freeze({status:'bounded',speed:f.interval(min,max),value:f.interval(valueMin,valueMax),cells:admitted.cells,
    gpuCertified:false,runtimeAdmitted:false,
    scope:'Reference directional rate over bilinear subcells, not GPU/root/normal admission'});
}
