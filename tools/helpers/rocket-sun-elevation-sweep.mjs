import assert from 'node:assert/strict';
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const unit=a=>{const n=Math.hypot(...a);assert.ok(Number.isFinite(n)&&n>1e-8,'Nondegenerate solar basis');return a.map(v=>v/n);};

/** Fixed QA azimuth; change illumination only, never field/camera settings. */
export function rocketSunElevationSweep(input){
  const up=unit(input.mission.forward);
  const f=['x','y','z'].map(k=>input.view.camForward[k]);
  const vertical=dot(f,up),horizontal=unit(f.map((v,i)=>v-up[i]*vertical));
  return [10,0,-5].map(elevation=>{
    const a=elevation*Math.PI/180,dir=unit(up.map((v,i)=>v*Math.sin(a)+horizontal[i]*Math.cos(a)));
    return {elevation,sunDir:{x:dir[0],y:dir[1],z:dir[2]}};
  });
}
