const smooth = (a,b,x) => { const t=Math.max(0,Math.min(1,(x-a)/(b-a))); return t*t*(3-2*t); };

/** Screen-space support heuristic, NOT a geometry visibility certificate. */
export function screenReflectionConfidence({pixel,size,residual,tolerance,depth,neighbors}={}){
  if(![pixel,size].every(v=>Array.isArray(v)&&v.length===2&&v.every(Number.isInteger))
    ||!Array.isArray(neighbors)||neighbors.length!==4
    ||![residual,tolerance,depth,...neighbors].every(Number.isFinite)
    ||residual<0||tolerance<=0||depth<=0||neighbors.some(value=>value<=0)
    ||size.some(value=>value<3)||pixel.some((value,i)=>value<1||value>=size[i]-1))return 0;
  const edge=Math.min(...pixel,...pixel.map((value,i)=>size[i]-1-value));
  const footprint=Math.max(tolerance,depth*.02);
  const continuity=Math.min(...neighbors.map(value=>1-smooth(1,2,Math.abs(value-depth)/footprint)));
  return smooth(0,2,edge)*(1-smooth(.5,1,residual/tolerance))*continuity;
}

export const screenReflectionConfidenceSource=`
fn screenReflectionConfidence(pixel:vec2i,size:vec2i,residual:f32,tolerance:f32,depth:f32,neighbors:vec4f)->f32 {
  if(any(size<vec2i(3))||any(pixel<vec2i(1))||any(pixel>=size-vec2i(1))
    ||!(residual>=0.0)||!(tolerance>0.0)||!(depth>0.0)||any(neighbors<=vec4f(0.0))
    ||!all(abs(vec3f(residual,tolerance,depth))<=vec3f(3.402823466e38))
    ||!all(abs(neighbors)<=vec4f(3.402823466e38))){return 0.0;}
  let edges=min(pixel,size-vec2i(1)-pixel);
  let edge=smoothstep(0.0,2.0,f32(min(edges.x,edges.y)));
  let metric=1.0-smoothstep(.5,1.0,residual/tolerance);
  let footprint=max(tolerance,depth*.02);
  let continuity=vec4f(1.0)-smoothstep(vec4f(1.0),vec4f(2.0),abs(neighbors-vec4f(depth))/footprint);
  return edge*metric*min(min(continuity.x,continuity.y),min(continuity.z,continuity.w));
}
`;
