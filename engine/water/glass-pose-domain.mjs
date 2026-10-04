import {validateLiquidGlassDomain} from './glass-volume-domain.mjs';

/** Material mask from a frozen local GPU pose, never the current game controls. */
export function glassDomainFromPose(position, quaternion, dimensions) {
  const pos=Array.from(position??[]),q=Array.from(quaternion??[]);
  const canonical=v=>Number.isFinite(v)&&Math.fround(v)===v;
  if(pos.length!==3||!pos.every(v=>canonical(v)&&Math.abs(v)<=4096)){
    throw new RangeError('published glass local position required');
  }
  if(q.length!==4||!q.every(canonical))throw new RangeError('published glass quaternion required');
  const norm=Math.hypot(...q);
  if(Math.abs(norm*norm-1)>2e-5)throw new RangeError('published glass quaternion required');
  const [x,y,z,w]=q.map(v=>v/norm);
  const inverse=[1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y),
    2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x),
    2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y)];
  const matrix=[];
  for(let row=0;row<3;row++){
    const coefficients=inverse.slice(row*3,row*3+3);
    matrix.push(...coefficients.map(Math.fround),
      Math.fround(-coefficients.reduce((sum,c,k)=>sum+c*pos[k],0)));
  }
  const values=Array.from(dimensions??[]);
  if(values.length!==4)throw new RangeError('four glass dimensions required');
  const [innerRadius,outerRadius,height,bottomThickness]=values;
  return validateLiquidGlassDomain({innerRadius,outerRadius,height,bottomThickness,worldToVessel:matrix});
}
