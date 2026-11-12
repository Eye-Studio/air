import * as f from './f64-reference-interval.mjs';
import * as g from './f32-coordinate-interval.mjs';
import {boundParentReferenceCoordinateMotion} from './parent-reference-coordinate-motion.mjs';
import {boundParentGridHeight} from './parent-grid-height-envelope.mjs';
import {boundBilinearGridDirectionalMotion} from './bilinear-grid-directional-motion.mjs';
import {boundSmoothEdgeWeightReference} from './smooth-edge-weight-reference.mjs';
const p=x=>f.interval(x,x),q=x=>g.interval(x,x),zero=p(0);
const flags={gpuCertified:false,runtimeAdmitted:false};
const unknown=reason=>Object.freeze({status:'unknown',reason,...flags});

/** Primary parent/fine smooth-reference rates; no secondary fine-detail graph. */
export function boundParentSampleReferenceMotion({parentGrid,fineGrid=null,fineTile=null,
  northPole,southPole,maxCells=64,referenceOnly=false,...ray}={}){
  if(typeof referenceOnly!=='boolean')throw TypeError('Reference-only policy must be boolean');
  try{
    const motion=boundParentReferenceCoordinateMotion(ray);
    if(motion.kind==='fallback')return unknown(motion.reason);
    if(!referenceOnly&&motion.gpuCoordinateStatus!=='bounded')return Object.freeze({...unknown(motion.gpuCoordinateReason),
      ...(motion.gpuCoordinates.failedAxes?{failedAxes:motion.gpuCoordinates.failedAxes,
        directionBounds:motion.gpuCoordinates.directionBounds}:{})});
    if(parentGrid?.width!==ray.width||parentGrid?.height!==ray.height)return unknown('Parent grid dimensions differ');
    const gpuSample=boundParentGridHeight({parentGrid,fineGrid,fineTile,northPole,southPole,coordinates:motion.gpuCoordinates});
    if(!referenceOnly&&gpuSample.status!=='bounded')return unknown(gpuSample.reason);
    let coordinates=motion.gpuCoordinates;
    if(referenceOnly){
      const c=motion.referenceCoordinates;
      if(c?.status!=='bounded')return unknown(c?.reason??'Reference coordinates unavailable');
      if(c.rawY.min<0||c.rawY.max>parentGrid.height-1)return unknown('Reference parent polar branch unsupported');
      coordinates={...c,texels:{x0:Math.floor(c.x.min),x1:Math.floor(c.x.max)+2,
        y0:Math.floor(c.rawY.min),y1:Math.floor(c.rawY.max)+2}};
    }
    const arithmetic=referenceOnly?f:g,scalar=referenceOnly?p:q;
    function sample(grid,texels,xSpeed,ySpeed,cx,cy){
      const d=boundBilinearGridDirectionalMotion({grid,x:cx,y:cy,xSpeed,ySpeed,maxCells});
      if(d.status!=='bounded')throw RangeError(d.reason);
      const raw=grid.query(texels);
      if(!Number.isFinite(raw.min)||!Number.isFinite(raw.max)||raw.min< -12000||raw.max>12000)
        throw RangeError('Physical finite reference grid values required');
      return {value:d.value,speed:d.speed};
    }
    const coarse=sample(parentGrid,coordinates.texels,motion.xSpeed,motion.rawYSpeed,coordinates.x,coordinates.rawY);
    const result=(height,speed)=>Object.freeze({status:'bounded',referenceHeight:height,
      referenceHeightSpeed:speed,gpuSample,referenceOnly,parameterDomain:motion.parameterDomain,...flags,
      scope:'Primary parent/fine bilinear reference rate; not secondary fine detail, source ownership, root, normal or GPU certificate'});
    if(fineGrid===null)return result(coarse.value,coarse.speed);
    const before=arithmetic.sub(arithmetic.add(coordinates.longitude,scalar(180)),arithmetic.mul(scalar(fineTile[0]),scalar(5)));
    const quotient=arithmetic.div(before,scalar(360)),wrap=Math.floor(quotient.min);
    if(wrap!==Math.floor(quotient.max))return unknown('Fine wrap uncertainty');
    const east=arithmetic.sub(before,arithmetic.mul(scalar(360),scalar(wrap)));
    const north=arithmetic.sub(arithmetic.sub(scalar(90),arithmetic.mul(scalar(fineTile[1]),scalar(5))),coordinates.latitude);
    if(east.max<=0||east.min>=10||north.max<=0||north.min>=10)return result(coarse.value,coarse.speed);
    if(east.min<=0||east.max>=10||north.min<=0||north.max>=10)return unknown('Fine support crossing');
    const northSpeed=f.interval(-motion.latitudeSpeed.max,-motion.latitudeSpeed.min);
    const wx=boundSmoothEdgeWeightReference({coordinate:east,speed:motion.longitudeSpeed,last:10,blend:.5});
    const wy=boundSmoothEdgeWeightReference({coordinate:north,speed:northSpeed,last:10,blend:.5});
    const product=f.mul(wx.value,wy.value),weight=f.interval(Math.max(0,product.min),Math.min(1,product.max));
    const weightSpeed=f.add(f.mul(wx.speed,wy.value),f.mul(wx.value,wy.speed));
    const x=arithmetic.add(arithmetic.mul(east,scalar(60)),scalar(.5)),y=arithmetic.add(arithmetic.mul(north,scalar(60)),scalar(.5));
    if(Math.floor(x.min)<0||Math.floor(y.min)<0||Math.floor(x.max)+2>602||Math.floor(y.max)+2>602)
      return unknown('Fine reference neighbors outside tile ABI');
    const fine=sample(fineGrid,{x0:Math.floor(x.min),x1:Math.floor(x.max)+2,
      y0:Math.floor(y.min),y1:Math.floor(y.max)+2},f.mul(motion.longitudeSpeed,p(60)),f.mul(northSpeed,p(60)),x,y);
    const delta=f.sub(fine.value,coarse.value);
    return result(f.add(coarse.value,f.mul(weight,delta)),f.add(coarse.speed,
      f.add(f.mul(weight,f.sub(fine.speed,coarse.speed)),f.mul(weightSpeed,delta))));
  }catch(error){if(!(error instanceof RangeError))throw error;return unknown(error.message);}
}
