const dot = (a,b) => a.x*b.x+a.y*b.y+a.z*b.z;
const scale = (a,s) => ({x:a.x*s,y:a.y*s,z:a.z*s});
const add = (a,b) => ({x:a.x+b.x,y:a.y+b.y,z:a.z+b.z});
const cross = (a,b) => ({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x});
function unit(a) {
  const length=Math.hypot(a.x,a.y,a.z);
  if(!Number.isFinite(length)||length<1e-8)throw RangeError('Nondegenerate camera sweep basis');
  return scale(a,1/length);
}

/** Rotate only the authored camera, retaining position, projection and scene. */
export function rocketViewSweep(view,surfaceUp) {
  const up=unit(surfaceUp),horizontal=unit(add(view.camForward,scale(up,-dot(view.camForward,up))));
  const right=unit(cross(up,horizontal));
  return [-45,0,45].map(pitch=>{
    const angle=pitch*Math.PI/180;
    const forward=unit(add(scale(horizontal,Math.cos(angle)),scale(up,Math.sin(angle))));
    return {name:pitch<0?'ground':pitch>0?'sky':'horizon',pitch,
      view:{...view,camForward:forward,camRight:right,camUp:unit(cross(forward,right))}};
  });
}
