/** Render-only detail filtering, never a modification to physical wave state.
 * Fine bands vanish before the coarse ring, including their height derivatives.
 */
export function spectralCascadeDetailWindow(cascade,x,z,center=[0,0]){
  if(!Number.isInteger(cascade)||cascade<0||cascade>2||!Array.isArray(center)||center.length!==2
    ||![x,z,...center].every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e6))
    throw RangeError('cascade detail window');
  if(cascade===0)return {weight:1,dx:0,dz:0};
  const inner=cascade===1?48:6,outer=cascade===1?64:8;
  const px=x-center[0],pz=z-center[1],r=Math.hypot(px,pz);
  if(r<=inner)return {weight:1,dx:0,dz:0};
  if(r>=outer)return {weight:0,dx:0,dz:0};
  const t=(r-inner)/(outer-inner),slope=-6*t*(1-t)/(outer-inner);
  return {weight:1-t*t*(3-2*t),dx:slope*px/r,dz:slope*pz/r};
}

export const spectralCascadeDetailWindowSource=/* wgsl */`
fn waterCascadeDetailWindow(cascade:u32,xz:vec2f,center:vec2f)->vec3f{
  if(cascade==0u){return vec3f(1.0,0.0,0.0);}
  let inner=select(6.0,48.0,cascade==1u);let outer=select(8.0,64.0,cascade==1u);
  let offset=xz-center;let radius=length(offset);
  if(radius<=inner){return vec3f(1.0,0.0,0.0);}
  if(radius>=outer){return vec3f(0.0);}
  let t=(radius-inner)/(outer-inner);let slope=-6.0*t*(1.0-t)/(outer-inner);
  return vec3f(1.0-t*t*(3.0-2.0*t),slope*offset/radius);
}
`;
