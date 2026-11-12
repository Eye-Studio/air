import * as f from './f64-reference-interval.mjs';
import {boundPointReferenceCoordinateMotion} from './point-reference-coordinate-motion.mjs';
import {boundPointGridValues} from './point-grid-value-envelope.mjs';
import {boundBilinearGridDirectionalMotion} from './bilinear-grid-directional-motion.mjs';
import {boundSmoothEdgeWeightReference} from './smooth-edge-weight-reference.mjs';

const zero=f.interval(0,0),flags={gpuCertified:false,runtimeAdmitted:false};
const unknown=reason=>Object.freeze({status:'unknown',reason,...flags});
const read=b=>f.interval(b?.min,b?.max);
const unionZero=b=>f.interval(Math.min(0,b.min),Math.max(0,b.max));

/** Real weighted correction only; raw support jumps have no derivative bound. */
export function boundWeightedPointCorrectionReference({grid,frame,origin,direction,t0,t1,parent,maxCells=64}={}){
  try{
    if(!Number.isSafeInteger(maxCells)||maxCells<1||maxCells>4096)return unknown('Derivative cell budget policy');
    const motion=boundPointReferenceCoordinateMotion({frame,origin,direction,t0,t1});
    if(motion.kind==='fallback')return unknown(motion.reason);
    const domain=motion.parameterDomain;
    if(parent?.status!=='bounded'||parent.parameterDomain?.min!==domain.min||parent.parameterDomain?.max!==domain.max)
      return unknown('Bounded parent on identical parameter domain required');
    const pv=read(parent.referenceHeight),ps=read(parent.referenceHeightSpeed);
    const shape=motion.frameGrid;
    if(grid?.width!==shape.width||grid?.height!==shape.height)return unknown('Point frame/grid dimensions differ');
    const gpuSample=boundPointGridValues({grid,coordinates:motion.gpuCoordinates,blendCells:shape.blendCells});
    const coordinates=motion.referenceCoordinates;
    if(coordinates?.status!=='bounded')return unknown(coordinates?.reason??'Reference coordinates unavailable');
    const finish=(value,speed)=>Object.freeze({status:'bounded',referenceCorrection:value,
      referenceCorrectionSpeed:speed,parameterDomain:domain,gpuSample,...flags});
    const x=coordinates.x,y=coordinates.y,lastX=shape.width-1,lastY=shape.height-1;
    if(x.max<0||x.min>lastX||y.max<0||y.min>lastY)return finish(zero,zero);
    const crossing=x.min<0||x.max>lastX||y.min<0||y.max>lastY;
    const cx=f.interval(Math.max(0,x.min),Math.min(lastX,x.max));
    const cy=f.interval(Math.max(0,y.min),Math.min(lastY,y.max));
    const texels={x0:Math.floor(cx.min),x1:Math.floor(cx.max)+2,y0:Math.floor(cy.min),y1:Math.floor(cy.max)+2};
    const raw=grid.query(texels);
    if(!Number.isFinite(raw.min)||!Number.isFinite(raw.max)||raw.min>raw.max||raw.min< -12000||raw.max>12000)
      return unknown('Physical finite point heights required');
    const h=boundBilinearGridDirectionalMotion({grid,x:cx,y:cy,xSpeed:motion.xSpeed,ySpeed:motion.ySpeed,maxCells});
    if(h.status!=='bounded')return unknown(h.reason);
    const wx=boundSmoothEdgeWeightReference({coordinate:cx,speed:motion.xSpeed,last:lastX,blend:shape.blendCells});
    const wy=boundSmoothEdgeWeightReference({coordinate:cy,speed:motion.ySpeed,last:lastY,blend:shape.blendCells});
    const product=f.mul(wx.value,wy.value);
    const weight=f.interval(Math.max(0,product.min),Math.min(1,product.max));
    const weightSpeed=f.add(f.mul(wx.speed,wy.value),f.mul(wx.value,wy.speed));
    const delta=f.sub(h.value,pv);
    let value=f.mul(delta,weight);
    let speed=f.add(f.mul(f.sub(h.speed,ps),weight),f.mul(delta,weightSpeed));
    if(crossing){value=unionZero(value);speed=unionZero(speed);}
    return finish(value,speed);
  }catch(error){if(!(error instanceof RangeError))throw error;return unknown(error.message);}
}
