/** OFF research: reuse whole-point-grid gradient metadata only inside its
 * guarded opaque actor domain. No field-value elision or iteration change. */
export function withOpaqueActorTraceBound(source,selector){
  if(source.includes('qaOpaqueActorBound'))throw Error('Fresh trace source required');
  const original=selector.functionRange(source,'globalReliefTraceSample').text;
  const begin=original.indexOf('{')+1;
  const counter='\n  qaRootWorkCalls+=1u;';
  const at=original.slice(begin).startsWith(counter)?begin+counter.length:begin;
  const changed=original.slice(0,at)+`
  let opaque = qaOpaqueActorBound(pos);
  if(opaque.x>0.0){return vec4f(globalReliefField(pos),opaque.x,opaque.y,0.0);}
`+original.slice(at);
  return source.replace(original,changed)+`
fn qaOpaqueActorBound(pos:vec3f)->vec2f{
  if(globalRelief[0]!=3.0&&globalRelief[0]!=4.0){return vec2f(-1.0,0.0);}
  let d=u32(globalRelief[15]);let frame=globalReliefPointFrameAt(d);
  // This candidate is restricted to normal rebased terrestrial frames.
  if(uGravityBodyRadius()<100000.0||uGravityBodyRadius()>8000000.0
    ||any(abs(pos)>vec3f(32768.0))||any(abs(uCamPos())>vec3f(32768.0))
    ||any(abs(frame.anchor.xyz)>vec3f(32768.0))){return vec2f(-1.0,0.0);}
  let radialClearance=globalReliefRadialAltitude(pos)-globalRelief[4]-4.0;
  if(!(radialClearance>1.0)){return vec2f(-1.0,0.0);}
  let coordinate=pointHeightCoordinate(frame,pos);
  let last=vec2f(frame.east.w,frame.north.w)-vec2f(1.0);
  // One full cell plus the existing two-metre reach reserve protects the
  // smoothstep endpoints and the zero actor-moat mask from boundary rounding.
  let inset=vec2f(frame.up.w+1.0);
  let edge=min(coordinate-inset,last-inset-coordinate);
  if(any(edge<=vec2f(0.0))||any(frame.gradient.xy<vec2f(0.0))){return vec2f(-1.0,0.0);}
  let span=max(frame.grid.xy,last-frame.grid.xy)/abs(frame.grid.zw);
  let cosine=cos(abs(atan2(frame.projection.x,frame.projection.y))+span.y)-0.00001;
  let radius=(uGravityBodyRadius()+globalRelief[4]-4.0)*0.9999;
  if(cosine<=0.000001||radius<=0.0){return vec2f(-1.0,0.0);}
  let angular=edge/abs(frame.grid.zw);
  // Clamp to the inner radial-domain boundary even for negative-field starts.
  let reach=min(radius*min(sin(angular.y),cosine*sin(angular.x))-2.0,radialClearance);
  if(reach<=1.0){return vec2f(-1.0,0.0);}
  let slope=length(frame.gradient.xy*abs(frame.grid.zw)/vec2f(radius*cosine,radius));
  let bound=sqrt(1.0+slope*slope)*1.01+0.0001;
  return vec2f(min(globalRelief[6],bound),reach);
}
`;
}

export function createOpaqueActorBoundDevice(device,selector,transform=withOpaqueActorTraceBound){
  let source=null;
  return {get source(){return source;},device:new Proxy(device,{get(target,key){
    if(key==='createShaderModule')return descriptor=>{
      if(!descriptor.code.includes('fn traceRasterFallbackMain('))return target.createShaderModule(descriptor);
      source=transform(descriptor.code,selector);return target.createShaderModule({...descriptor,code:source});
    };
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }})};
}
