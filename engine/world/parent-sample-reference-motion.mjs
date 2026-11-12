import * as f from './f64-reference-interval.mjs';
import * as g from './f32-coordinate-interval.mjs';
import {boundParentReferenceCoordinateMotion} from './parent-reference-coordinate-motion.mjs';
import {boundParentGridHeight} from './parent-grid-height-envelope.mjs';
import {boundBilinearGridDerivatives} from './bilinear-grid-derivative-envelope.mjs';
import {boundSmoothEdgeWeightReference} from './smooth-edge-weight-reference.mjs';
const p=x=>f.interval(x,x),q=x=>g.interval(x,x),zero=p(0);
const flags={gpuCertified:false,runtimeAdmitted:false};
const unknown=reason=>Object.freeze({status:'unknown',reason,...flags});

/** Primary parent/fine smooth-reference rates; no secondary fine-detail graph. */
export function boundParentSampleReferenceMotion({parentGrid,fineGrid=null,fineTile=null,
  northPole,southPole,maxCells=64,...ray}={}){
  try{
    const motion=boundParentReferenceCoordinateMotion(ray);
    if(motion.kind==='fallback')return unknown(motion.reason);
    if(motion.gpuCoordinateStatus!=='bounded')return Object.freeze({...unknown(motion.gpuCoordinateReason),
      ...(motion.gpuCoordinates.failedAxes?{failedAxes:motion.gpuCoordinates.failedAxes,
        directionBounds:motion.gpuCoordinates.directionBounds}:{})});
    if(parentGrid?.width!==ray.width||parentGrid?.height!==ray.height)return unknown('Parent grid dimensions differ');
    const coordinates=motion.gpuCoordinates;
    const gpuSample=boundParentGridHeight({parentGrid,fineGrid,fineTile,northPole,southPole,coordinates});
    if(gpuSample.status!=='bounded')return unknown(gpuSample.reason);
    function sample(grid,texels,xSpeed,ySpeed){
      const d=boundBilinearGridDerivatives({grid,texels,maxCells});
      if(d.status!=='bounded')throw RangeError(d.reason);
      const raw=grid.query(texels);
      return {value:f.interval(raw.min,raw.max),speed:f.add(f.mul(d.dx,xSpeed),f.mul(d.dy,ySpeed))};
    }
    const coarse=sample(parentGrid,coordinates.texels,motion.xSpeed,motion.rawYSpeed);
    const result=(height,speed)=>Object.freeze({status:'bounded',referenceHeight:height,
      referenceHeightSpeed:speed,gpuSample,parameterDomain:motion.parameterDomain,...flags,
      scope:'Primary parent/fine bilinear reference rate; not secondary fine detail, source ownership, root, normal or GPU certificate'});
    if(fineGrid===null)return result(coarse.value,coarse.speed);
    const before=g.sub(g.add(coordinates.longitude,q(180)),g.mul(q(fineTile[0]),q(5)));
    const quotient=g.div(before,q(360)),wrap=Math.floor(quotient.min);
    if(wrap!==Math.floor(quotient.max))return unknown('Fine wrap uncertainty');
    const east=g.sub(before,g.mul(q(360),q(wrap)));
    const north=g.sub(g.sub(q(90),g.mul(q(fineTile[1]),q(5))),coordinates.latitude);
    if(east.max<=0||east.min>=10||north.max<=0||north.min>=10)return result(coarse.value,coarse.speed);
    if(east.min<=0||east.max>=10||north.min<=0||north.max>=10)return unknown('Fine support crossing');
    const northSpeed=f.interval(-motion.latitudeSpeed.max,-motion.latitudeSpeed.min);
    const wx=boundSmoothEdgeWeightReference({coordinate:east,speed:motion.longitudeSpeed,last:10,blend:.5});
    const wy=boundSmoothEdgeWeightReference({coordinate:north,speed:northSpeed,last:10,blend:.5});
    const product=f.mul(wx.value,wy.value),weight=f.interval(Math.max(0,product.min),Math.min(1,product.max));
    const weightSpeed=f.add(f.mul(wx.speed,wy.value),f.mul(wx.value,wy.speed));
    const x=g.add(g.mul(east,q(60)),q(.5)),y=g.add(g.mul(north,q(60)),q(.5));
    const fine=sample(fineGrid,{x0:Math.floor(x.min),x1:Math.floor(x.max)+2,
      y0:Math.floor(y.min),y1:Math.floor(y.max)+2},f.mul(motion.longitudeSpeed,p(60)),f.mul(northSpeed,p(60)));
    const delta=f.sub(fine.value,coarse.value);
    return result(f.add(coarse.value,f.mul(weight,delta)),f.add(coarse.speed,
      f.add(f.mul(weight,f.sub(fine.speed,coarse.speed)),f.mul(weightSpeed,delta))));
  }catch(error){if(!(error instanceof RangeError))throw error;return unknown(error.message);}
}
