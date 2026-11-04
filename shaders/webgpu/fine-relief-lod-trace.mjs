import { createFineReliefLodGeographicSamplingWGSL } from './fine-relief-lod-sampling.mjs';
import './ray-intersections.js';

function functionSource(source, name) {
  const at = source.indexOf(`fn ${name}(`), open = source.indexOf('{', at);
  if (at < 0 || open < 0 || source.indexOf(`fn ${name}(`, at + 1) >= 0) throw Error(`Unique shared WGSL function ${name} required`);
  let depth = 1, end = open + 1;
  for (; end < source.length && depth; end++) { if (source[end] === '{') depth++; else if (source[end] === '}') depth--; }
  if (depth) throw Error('Incomplete shared WGSL function');
  return source.slice(at, end);
}

/** Experimental selected-field tracer. Disabled sampling packet stays disabled
 * for the legacy renderer. Config is an independent owned preparation contract.
 * Requires existing world u* accessors; no bindings or production registration.
 */
export function createFineReliefLodTraceWGSL({ storageName = 'lodHeights', prefix = 'fineTrace', maxSteps = 192 } = {}) {
  if (![storageName, prefix].every(s => typeof s === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(s))
    || !Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 1024) throw TypeError('LOD trace shader configuration');
  const sample = `${prefix}Surface`, chunks = globalThis.EngineShaderChunks.webgpuRay;
  const world = chunks.createGlobalReliefWGSL();
  const functions = ['globalReliefRadialAltitude', 'globalReliefDirection', 'globalReliefLatLon']
    .map(name => functionSource(world, name)).join('\n')
    .replaceAll('globalReliefRadialAltitude', `${prefix}Altitude`).replaceAll('globalReliefDirection', `${prefix}Direction`)
    .replaceAll('globalReliefLatLon', `${prefix}LatLon`);
  const shell = functionSource(chunks.createRayIntersectionsWGSL(), 'intersectGravityBodyShellRange')
    .replaceAll('intersectGravityBodyShellRange', `${prefix}Shell`);
  return createFineReliefLodGeographicSamplingWGSL({ storageName, prefix: sample, headerValidated: true }) + functions + shell + `
fn ${prefix}ConfigOk(cfg: array<vec4f, 4>) -> bool {
  if (!${sample}HeaderOk()) { return false; }
  for (var i=0u; i<4u; i++) { for (var j=0u; j<4u; j++) {
    if (!${sample}Finite(cfg[i][j])) { return false; }
  } }
  let d=u32(${storageName}[15]);
  return cfg[0].x==1.0 && cfg[0].y==uGravityBodyRadius() && cfg[0].y>=100000.0 && cfg[0].y<=1099511627776.0
    && cfg[0].z<=cfg[0].w && cfg[1].x>=1.0 && cfg[1].x<=1e6
    && cfg[0].z>=-12001.0 && cfg[0].w<=10001.0
    && cfg[1].y>cfg[0].y*0.5 && cfg[1].y<=cfg[0].y+cfg[0].z
    && cfg[1].z==${storageName}[d+4u] && cfg[1].w>=0.0
    && all(cfg[2]==vec4f(0.0)) && all(cfg[3]==vec4f(0.0));
}
// (field, valid); HeaderOk is checked once by Trace, not at every march sample.
fn ${prefix}Field(pos: vec3f) -> vec2f {
  let ll=${prefix}LatLon(${prefix}Direction(pos));
  let height=${sample}GeographicSample(ll);
  let field=${prefix}Altitude(pos)-height.x;
  return vec2f(field, select(0.0,1.0,height.y>0.5 && ${sample}Finite(field)));
}
// (ray parameter, status, field queries, 0). Status:0 unsupported,1 hit,2 miss,
// 3 work exhausted. Unsupported/exhausted MUST use the canonical source caller.
fn ${prefix}Trace(ro:vec3f, rd:vec3f, minimum:f32, maximum:f32, cfg:array<vec4f,4>) -> vec4f {
  if (!${prefix}ConfigOk(cfg) || !${sample}Finite(minimum) || !${sample}Finite(maximum)
    || minimum<0.0 || maximum<minimum || maximum>1099511627776.0) { return vec4f(-1.0,0.0,0.0,0.0); }
  for(var i=0u;i<3u;i++){if(!${sample}Finite(ro[i])||!${sample}Finite(rd[i])||abs(ro[i])>1099511627776.0||abs(rd[i])>1e6){return vec4f(-1.0,0.0,0.0,0.0);}}
  let speed=length(rd);
  if(!${sample}Finite(speed)||!(speed>1e-12)){return vec4f(-1.0,0.0,0.0,0.0);}
  let sumRadius=cfg[0].y+cfg[0].w;
  // One positive F32 successor encloses addition even when it rounded inward.
  let outerRadius=bitcast<f32>(bitcast<u32>(sumRadius)+1u);
  let bodyOrigin=normalize(uCamPos()-uBodyCenter())*(uGravityBodyRadius()+uCameraHeight())+ro-uCamPos();
  let closest=length(bodyOrigin-rd*(dot(bodyOrigin,rd)/dot(rd,rd)));
  let shellGuard=0.000030517578125*(length(bodyOrigin)+outerRadius);
  if(!${sample}Finite(closest)||!${sample}Finite(shellGuard)||abs(closest-outerRadius)<=shellGuard){return vec4f(-1.0,0.0,0.0,0.0);}
  if(closest>outerRadius+shellGuard){return vec4f(-1.0,2.0,0.0,0.0);}
  let outer=${prefix}Shell(ro,rd,outerRadius);
  if(!${sample}Finite(outer.x)||!${sample}Finite(outer.y)){return vec4f(-1.0,0.0,0.0,0.0);}
  let start=max(minimum,max(outer.x,0.0));let end=min(maximum,outer.y);
  if(!(start<=end)){
    let endpointGuard=sqrt(4.0*outerRadius*shellGuard+shellGuard*shellGuard)/speed;
    if(outer.y>=minimum-endpointGuard && outer.x<=maximum+endpointGuard){return vec4f(-1.0,0.0,0.0,0.0);}
    return vec4f(-1.0,2.0,0.0,0.0);
  }
  let inner=${prefix}Shell(ro,rd,cfg[1].y);
  if(!${sample}Finite(inner.x)||!${sample}Finite(inner.y)){return vec4f(-1.0,0.0,0.0,0.0);}
  var t=start;var queries=1.0;var f=${prefix}Field(ro+rd*t);
  if(f.y<0.5){return vec4f(-1.0,0.0,queries,0.0);}
  if(abs(f.x)<=max(0.05,abs(t)*speed*1e-6)){return vec4f(t,1.0,queries,0.0);}
  if(f.x<0.0){return vec4f(-1.0,0.0,queries,0.0);}
  let rate=cfg[1].x*speed;var conservative=false;
  for(var i=0;i<${maxSteps};i++){
    let factor=select(1.5,1.0,conservative);
    var next=min(t+abs(f.x)/rate*factor,end);
    // The slope contract applies only outside the prepared inner sphere.
    if(inner.x>=t && inner.x<next){next=inner.x;}
    if(!(next>t)){return vec4f(-1.0,0.0,queries,0.0);}
    let q=${prefix}Field(ro+rd*next);queries+=1.0;
    if(q.y<0.5){return vec4f(-1.0,0.0,queries,0.0);}
    if(!conservative && (f.x*q.x<=0.0 || abs(f.x)+abs(q.x)<=rate*(next-t)*1.00001)){
      conservative=true;continue;
    }
    conservative=false;
    if(abs(q.x)<=max(0.05,abs(next)*speed*1e-6)){return vec4f(next,1.0,queries,0.0);}
    if(f.x*q.x<=0.0){
      let delta=q.x-f.x;var root=next;
      if(abs(delta)>1e-30){root=t-f.x*(next-t)/delta;}
      return vec4f(clamp(root,start,end),1.0,queries,0.0);
    }
    if(next>=end-1e-12){return vec4f(-1.0,2.0,queries,0.0);}
    if(inner.x>=t && next>=inner.x){return vec4f(-1.0,0.0,queries,0.0);}
    t=next;f=q;
  }
  return vec4f(-1.0,3.0,queries,0.0);
}
`;
}
