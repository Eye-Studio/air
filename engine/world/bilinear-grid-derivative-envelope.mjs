import {interval,sub} from './f64-reference-interval.mjs';

/** Reference-grid partial derivatives only, in height units per texel.
 * texels must include every bilinear neighbor, as in buildHeightEnvelope.query.
 * Each enumerated cell includes its own one-sided edge limits, not a C1 normal.
 * Include both adjacent cells to cover both sides of an interior grid line.
 * Geography, blending, GPU rounding and source authentication are separate.
 */
export function boundBilinearGridDerivatives({grid,texels,maxCells=64}={}){
  if(!grid||!Object.isFrozen(grid)||typeof grid.query!=='function'
    ||![grid.width,grid.height].every(n=>Number.isSafeInteger(n)&&n>=2)
    ||typeof grid.periodicX!=='boolean'||!Object.isFrozen(grid.global)
    ||!texels||!['x0','x1','y0','y1'].every(k=>Number.isSafeInteger(texels[k]))
    ||texels.x1-texels.x0<2||texels.y1-texels.y0<2
    ||!Number.isSafeInteger(maxCells)||maxCells<1||maxCells>4096)
    throw RangeError('Immutable grid, complete bilinear texel rectangle and bounded cell budget required');
  const width=texels.x1-texels.x0-1,height=texels.y1-texels.y0-1;
  const cells=width*height;
  const flags={gpuCertified:false,runtimeAdmitted:false};
  if(!Number.isSafeInteger(cells)||cells>maxCells)return Object.freeze({status:'unknown',reason:'derivative cell budget',...flags});
  const points=new Map();
  function at(x,y){
    const key=x+'/'+y;
    if(!points.has(key)){
      const value=grid.query({x0:x,y0:y,x1:x+1,y1:y+1});
      if(!value||!Number.isFinite(value.min)||value.min!==value.max)
        throw RangeError('Exact finite grid point query required');
      points.set(key,value.min);
    }
    return points.get(key);
  }
  const difference=(a,b)=>a===b?interval(0,0):sub(interval(a,a),interval(b,b));
  let dxMin=Infinity,dxMax=-Infinity,dyMin=Infinity,dyMax=-Infinity;
  for(let y=texels.y0;y<texels.y1-1;y++)for(let x=texels.x0;x<texels.x1-1;x++){
    const a=at(x,y),b=at(x+1,y),c=at(x,y+1),d=at(x+1,y+1);
    for(const edge of [difference(b,a),difference(d,c)]){dxMin=Math.min(dxMin,edge.min);dxMax=Math.max(dxMax,edge.max);}
    for(const edge of [difference(c,a),difference(d,b)]){dyMin=Math.min(dyMin,edge.min);dyMax=Math.max(dyMax,edge.max);}
  }
  return Object.freeze({status:'bounded',dx:interval(dxMin,dxMax),dy:interval(dyMin,dyMax),
    cells,pointQueries:points.size,...flags,
    scope:'Piecewise bilinear reference grid per-texel derivatives; not geographic/blended/WGSL field or normal certificate'});
}
