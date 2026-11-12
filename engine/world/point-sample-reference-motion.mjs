import * as f from './f64-reference-interval.mjs';
import {boundPointReferenceCoordinateMotion} from './point-reference-coordinate-motion.mjs';
import {boundPointGridValues} from './point-grid-value-envelope.mjs';
import {boundBilinearGridDerivatives} from './bilinear-grid-derivative-envelope.mjs';
import {boundSmoothEdgeWeightReference} from './smooth-edge-weight-reference.mjs';
const zero=f.interval(0,0),one=f.interval(1,1);
const flags={gpuCertified:false,runtimeAdmitted:false};
const unknown=reason=>Object.freeze({status:'unknown',reason,...flags});

/** Canonical raw point sample/weight reference motion. Strict support domains;
 * no support jump, source-generation, composed-field or GPU admission implied.
 */
export function boundPointSampleReferenceMotion({grid,maxCells=64,...ray}={}){
  try{
    if(!Number.isSafeInteger(maxCells)||maxCells<1||maxCells>4096)return unknown('derivative cell budget policy');
    const motion=boundPointReferenceCoordinateMotion(ray);
    if(motion.kind==='fallback')return unknown(motion.reason);
    if(motion.gpuCoordinateStatus!=='bounded')return unknown('GPU coordinate domain: '+motion.gpuCoordinateReason);
    const shape=motion.frameGrid,coordinates=motion.gpuCoordinates;
    if(grid?.width!==shape.width||grid?.height!==shape.height)return unknown('Point frame/grid dimensions differ');
    const sample=boundPointGridValues({grid,coordinates,blendCells:shape.blendCells});
    if(sample.status!=='bounded')return unknown(sample.reason);
    const x=coordinates.x,y=coordinates.y,lastX=shape.width-1,lastY=shape.height-1;
    if(x.max<0||x.min>lastX||y.max<0||y.min>lastY)
      return Object.freeze({status:'bounded',referenceHeight:zero,referenceWeight:zero,
        referenceHeightSpeed:zero,referenceWeightSpeed:zero,gpuSample:sample,parameterDomain:motion.parameterDomain,...flags,
        scope:'Entirely outside canonical point support; not composed field or GPU certificate'});
    if(x.min<0||x.max>lastX||y.min<0||y.max>lastY)return unknown('Raw point support crossing');
    const derivatives=boundBilinearGridDerivatives({grid,texels:coordinates.texels,maxCells});
    if(derivatives.status!=='bounded')return unknown(derivatives.reason);
    const raw=grid.query(coordinates.texels);
    const wx=boundSmoothEdgeWeightReference({coordinate:x,speed:motion.xSpeed,last:lastX,blend:shape.blendCells});
    const wy=boundSmoothEdgeWeightReference({coordinate:y,speed:motion.ySpeed,last:lastY,blend:shape.blendCells});
    const product=f.mul(wx.value,wy.value);
    const isOne=v=>v.min===1&&v.max===1,isZero=v=>v.min===0&&v.max===0;
    const weight=isOne(wx.value)&&isOne(wy.value)?one:f.interval(Math.max(0,product.min),Math.min(1,product.max));
    return Object.freeze({status:'bounded',referenceHeight:f.interval(raw.min,raw.max),referenceWeight:weight,
      referenceHeightSpeed:f.add(f.mul(derivatives.dx,motion.xSpeed),f.mul(derivatives.dy,motion.ySpeed)),
      referenceWeightSpeed:isZero(wx.speed)&&isZero(wy.speed)?zero:f.add(f.mul(wx.speed,wy.value),f.mul(wx.value,wy.speed)),
      gpuSample:sample,parameterDomain:motion.parameterDomain,cells:derivatives.cells,...flags,
      scope:'Piecewise bilinear height and smooth weight reference rates; not parent/mask/composed-field, source ownership or GPU certificate'});
  }catch(error){if(!(error instanceof RangeError))throw error;return unknown(error.message);}
}
