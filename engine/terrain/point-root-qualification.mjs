import { pointFieldFrameCoordinate } from './point-height-field.mjs';
import { boundPointFrameSegment, pointFrameIntervalArithmetic } from './point-frame-segment.mjs';

const vector = value => value && ['x','y','z'].every(k => typeof value[k] === 'number' && Number.isFinite(value[k]));
const array = p => [p.x,p.y,p.z];
const dot = (a,b) => a.reduce((sum,v,i) => sum+v*b[i],0);
const {add,subtract,multiply,square,divide,sqrt}=pointFrameIntervalArithmetic;
const scale = (a,b) => multiply(a,[b,b]);

/** Diagnostic-only continuous stored-frame model. This does NOT certify the
 * sequence of f32 WGSL evaluations, canonical tolerance-band first return,
 * normals, v4 blends or primary admission. No render path imports this module.
 */
export function createPointRootQualifier({ frame: input, samples: source, radius, camera, version=3,
  subdivisions=8, minimumDecrease=1e-4, maxSourceCells=65536 }={}) {
  if (!(input instanceof Float32Array) || input.length!==32 || !input.every(Number.isFinite)
    || input[28]!==1 || input[29]!==3855
    || typeof SharedArrayBuffer!=='undefined'&&input.buffer instanceof SharedArrayBuffer) throw TypeError('Point root frame');
  const frame=input.slice(),width=frame[7],height=frame[11],blend=frame[15];
  if (![width,height].every(n=>Number.isInteger(n)&&n>=3&&n<=1025) || !(blend>=1&&blend<Math.min(width,height)/2)
    || !(frame[18]>0&&frame[19]<0) || !(source instanceof Float32Array) || source.length!==width*height
    || typeof SharedArrayBuffer!=='undefined'&&source.buffer instanceof SharedArrayBuffer) throw TypeError('Point root source');
  if (!Number.isFinite(radius)||radius<=0||!vector(camera?.position)||!vector(camera?.up)
    || !Number.isFinite(camera.height) || ![3,4].includes(version)
    || !Number.isInteger(subdivisions)||subdivisions<1||subdivisions>64
    || !Number.isFinite(minimumDecrease)||minimumDecrease<=0
    || !Number.isInteger(maxSourceCells)||maxSourceCells<1||maxSourceCells>1048576) throw RangeError('Point root model');
  const samples=source.slice();
  if(!samples.every(n=>Number.isFinite(n)&&Number.isFinite(radius+n)&&radius+n>0))throw TypeError('Point root finite radial samples');
  const cam=array(camera.position),up=array(camera.up),camHeight=camera.height;
  if(Math.abs(dot(up,up)-1)>1e-4||!(radius+camHeight>0))throw RangeError('Point root radial frame');
  function coordinate(position){return pointFieldFrameCoordinate(frame,position);}
  function inCore(uv){return uv&&uv[0]>blend&&uv[1]>blend&&uv[0]<width-1-blend&&uv[1]<height-1-blend;}
  function field(position){
    const uv=coordinate(position);if(!inCore(uv))return null;
    const [x,y]=uv,i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
    const row=(a,b,t)=>a+(b-a)*t;
    const h=row(row(samples[j*width+i],samples[j*width+i+1],u),
      row(samples[(j+1)*width+i],samples[(j+1)*width+i+1],u),v);
    const d=position.map((p,k)=>p-cam[k]),vertical=dot(d,up),tangent=d.map((p,k)=>p-up[k]*vertical);
    const ch=camHeight+vertical,tt=dot(tangent,tangent);
    // Match the canonical rationalized expression, not |absolute ECEF|-R.
    return (ch*(2*radius+ch)+tt)/(Math.sqrt((radius+ch)**2+tt)+radius)-h;
  }
  function radialDerivative(origin,direction,lo,hi){
    const d=origin.map((p,k)=>subtract([p,p],[cam[k],cam[k]]));
    const vertical=d.reduce((sum,v,k)=>add(sum,scale(v,up[k])),[0,0]);
    const rate=direction.reduce((sum,v,k)=>add(sum,multiply([v,v],[up[k],up[k]])),[0,0]);
    const a=add(add([radius,radius],[camHeight,camHeight]),add(vertical,multiply(rate,[lo,hi])));
    const tangent=d.map((p,k)=>subtract(p,scale(vertical,up[k]))),speed=direction.map((p,k)=>subtract([p,p],scale(rate,up[k])));
    let norm2=square(a),numerator=multiply(a,rate);
    for(let k=0;k<3;k++){
      const b=add(tangent[k],multiply(speed[k],[lo,hi]));norm2=add(norm2,square(b));numerator=add(numerator,multiply(b,speed[k]));
    }
    if(!(norm2[0]>0)||!norm2.every(Number.isFinite))return null;
    const value=divide(numerator,sqrt(norm2));
    // Numerical allowance only; not a certificate of f32 shader discontinuities.
    const allowance=1e-10*Math.max(1,...value.map(Math.abs));
    return [value[0]-allowance,value[1]+allowance];
  }
  function heightPartials(uv,remaining){
    const x0=Math.floor(uv.x[0]),x1=Math.floor(uv.x[1]),y0=Math.floor(uv.y[0]),y1=Math.floor(uv.y[1]);
    const cells=(x1-x0+1)*(y1-y0+1);if(cells>remaining)return null;
    let lowX=Infinity,highX=-Infinity,lowY=Infinity,highY=-Infinity;
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      for(const row of [y,y+1]){const a=samples[row*width+x+1],b=samples[row*width+x],d=subtract([a,a],[b,b]);lowX=Math.min(lowX,d[0]);highX=Math.max(highX,d[1]);}
      for(const col of [x,x+1]){const a=samples[(y+1)*width+col],b=samples[y*width+col],d=subtract([a,a],[b,b]);lowY=Math.min(lowY,d[0]);highY=Math.max(highY,d[1]);}
    }
    return {x:[lowX,highX],y:[lowY,highY],cells};
  }
  function inspect({ origin, direction, tRange, bracket }={}){
    if(!vector(origin)||!vector(direction)||!Array.isArray(tRange)||tRange.length!==2||!Array.isArray(bracket)||bracket.length!==2
      ||![...tRange,...bracket].every(Number.isFinite)||!(tRange[0]>=0&&tRange[1]>tRange[0])
      ||!(bracket[0]>=tRange[0]&&bracket[1]<=tRange[1]&&bracket[1]>bracket[0])
      ||!(Math.hypot(...array(direction))>1e-12))throw RangeError('Point root ray segment');
    const fallback=reason=>Object.freeze({status:'fallback',reason});
    if(version!==3)return fallback('composed-field-not-qualified');
    const ro=array(origin),rd=array(direction),at=t=>ro.map((v,k)=>v+rd[k]*t);
    let rateUpper=-Infinity,cells=0;
    const witnesses=[];
    for(let i=0;i<subdivisions;i++){
      const lo=tRange[0]+(tRange[1]-tRange[0])*i/subdivisions,hi=tRange[0]+(tRange[1]-tRange[0])*(i+1)/subdivisions;
      const bound=boundPointFrameSegment({frame,origin,direction,tRange:[lo,hi]});
      if(!bound)return fallback('point-projection-uncertain');
      const uv=bound.coordinate;
      if(!(uv.x[0]>blend&&uv.x[1]<width-1-blend&&uv.y[0]>blend&&uv.y[1]<height-1-blend))return fallback('prefix-leaves-point-core');
      const partials=heightPartials(uv,maxSourceCells-cells);if(!partials)return fallback('source-cell-work-budget');
      const hRate=add(multiply(partials.x,bound.derivative.x),multiply(partials.y,bound.derivative.y));
      const altitudeRate=radialDerivative(ro,rd,lo,hi);if(!altitudeRate)return fallback('radial-projection-uncertain');
      const fieldUpper=subtract(altitudeRate,hRate)[1];
      if(!Number.isFinite(fieldUpper)||fieldUpper>=-minimumDecrease)return fallback('prefix-not-strictly-decreasing');
      cells+=partials.cells;rateUpper=Math.max(rateUpper,fieldUpper);
      witnesses.push(Object.freeze({tRange:Object.freeze([lo,hi]),coordinate:uv,fieldDerivativeUpper:fieldUpper}));
    }
    const start=field(at(tRange[0])),left=field(at(bracket[0])),right=field(at(bracket[1]));
    if(![start,left,right].every(v=>typeof v==='number'&&Number.isFinite(v))||!(start>0&&left>0&&right<0))return fallback('no-outside-to-inside-bracket');
    let a=bracket[0],b=bracket[1];
    for(let i=0;i<24;i++){
      const middle=(a+b)/2,value=field(at(middle));
      if(value===null||!Number.isFinite(value))return fallback('refinement-left-qualified-core');
      if(value>0)a=middle;else b=middle;
    }
    const t=(a+b)/2,residual=field(at(t));
    return Object.freeze({status:'continuous-model-candidate',rateUpper,cells,
      fieldAtStart:start,bracketFields:Object.freeze([left,right]),distance:t,residual,
      interval:Object.freeze([a,b]),witnesses:Object.freeze(witnesses),
      limitation:'Stored-coefficient continuous model only; no GPU f32 first-return, normal or primary admission certificate'});
  }
  return Object.freeze({inspect});
}
