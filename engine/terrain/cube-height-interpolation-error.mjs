import {cubePoint,CUBE_FACES} from '../geometry/cube-sphere.mjs';

/** Uniform positional error for any source-sampled triangle inside one cube
 * microquad, including boundary fans. The caller supplies a uniform residual
 * of h(lat,lon) against ONE affine geographic plane on the entire quad.
 * Longitude MUST use one continuous unwrapped chart across the date line;
 * principal atan2 longitude is discontinuous and cannot satisfy that contract.
 * Exact-arithmetic derivative bound plus heuristic f64 reserve, not GPU proof. */
export function boundCubeHeightInterpolation(options={}) {
  if(!options||typeof options!=='object'||Array.isArray(options))throw RangeError('Cube interpolation options');
  const {cell,radius,minimumHeight,maximumHeight,residualMeters,slopeLatitude,slopeLongitude}=options;
  if(!cell||!CUBE_FACES.includes(cell.face)||!Number.isInteger(cell.level)||cell.level<0||cell.level>30
    ||![cell.x,cell.y].every(n=>Number.isInteger(n)&&n>=0&&n<2**cell.level))throw RangeError('Cube interpolation cell');
  if(![radius,minimumHeight,maximumHeight,residualMeters,slopeLatitude,slopeLongitude].every(n=>typeof n==='number'&&Number.isFinite(n))
    ||radius<100000||minimumHeight>maximumHeight||radius+minimumHeight<=0||residualMeters<0)
    throw RangeError('Cube interpolation source bounds');
  const d=2/2**cell.level,u=2*cell.x/2**cell.level-1,v=2*cell.y/2**cell.level-1;
  const corners=[[u,v],[u+d,v],[u,v+d],[u+d,v+d]].map(([a,b])=>cubePoint(cell.face,a,b));
  const axisMinimum=i=>{
    const lo=Math.min(...corners.map(p=>p[i])),hi=Math.max(...corners.map(p=>p[i]));
    return lo<=0&&hi>=0?0:Math.min(Math.abs(lo),Math.abs(hi));
  };
  const r=Math.hypot(axisMinimum(0),axisMinimum(1),axisMinimum(2));
  const rho=Math.hypot(axisMinimum(0),axisMinimum(2));
  if(!(rho>0))throw RangeError('Cube interpolation polar chart budget');
  // Longitude Hessian <=1/rho^2. Latitude=atan2(y,rho): the
  // atan2 term is <=1/r^2 and its rho-composition term <=1/(r*rho).
  const degrees=180/Math.PI,diameter=Math.SQRT2*d;
  const chartErrorMeters=(Math.abs(slopeLatitude)*(1/(r*r)+1/(r*rho))
    +Math.abs(slopeLongitude)/(rho*rho))*degrees*diameter*diameter/2;
  // h - sum(lambda*h_i): the affine-plane residual contributes twice.
  const heightErrorMeters=2*residualMeters+chartErrorMeters;
  // ||D² normalize(q)|| <=6/r². Taylor's barycentric remainder and
  // the height/normal covariance are separate; slope is not height error.
  const maximumRadius=radius+maximumHeight;
  const curvatureMeters=3*maximumRadius*diameter*diameter/(r*r);
  const couplingMeters=(maximumHeight-minimumHeight)*diameter/r;
  const arithmeticAllowanceMeters=2048*Number.EPSILON*Math.max(1,maximumRadius,Math.abs(slopeLatitude),Math.abs(slopeLongitude),heightErrorMeters);
  const positionErrorMeters=heightErrorMeters+curvatureMeters+couplingMeters+arithmeticAllowanceMeters;
  if(![chartErrorMeters,curvatureMeters,couplingMeters,positionErrorMeters].every(Number.isFinite))
    throw RangeError('Cube interpolation arithmetic overflow');
  return Object.freeze({positionErrorMeters,heightErrorMeters,chartErrorMeters,curvatureMeters,couplingMeters,
    arithmeticAllowanceMeters,arithmeticCertified:false,gpuAdmitted:false});
}
