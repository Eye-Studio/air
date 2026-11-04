import { createFineReliefLodTraceWGSL } from './fine-relief-lod-trace.mjs';

/** Selected geometry plus the existing v1 finite-difference normal policy.
 * Independent normal source/filtering may be preferable to geometry LOD; this
 * helper exposes that comparison without changing production shading.
 */
export function createFineReliefLodRenderWGSL(options = {}) {
  const trace = createFineReliefLodTraceWGSL(options);
  const { storageName = 'lodHeights', prefix = 'fineTrace' } = options;
  return trace + `
fn ${prefix}Normal(pos:vec3f,cfg:array<vec4f,4>) -> vec4f {
  if(!${prefix}ConfigOk(cfg)){return vec4f(0.0);}
  let direction=${prefix}Direction(pos);let ll=${prefix}LatLon(direction);
  var eastCoordinate=ll.y+180.0-${storageName}[11]*5.0;
  eastCoordinate-=360.0*floor(eastCoordinate/360.0);
  let coordinate=vec2f(eastCoordinate,90.0-${storageName}[12]*5.0-ll.x);
  var weight=0.0;
  if(all(coordinate>=vec2f(0.0))&&all(coordinate<=vec2f(10.0))){
    let w=smoothstep(vec2f(0.0),vec2f(0.5),min(coordinate,vec2f(10.0)-coordinate));weight=w.x*w.y;
  }
  let gridHeight=select(${storageName}[3],10800.0,weight>0.0);
  let cellAng=3.14159265/max(gridHeight,2.0);
  let eps=max(uGravityBodyRadius()*cellAng,1.0);
  var east=cross(vec3f(0.0,1.0,0.0),direction);
  if(dot(east,east)<1e-20){east=vec3f(1.0,0.0,0.0);}else{east=normalize(east);}
  let north=normalize(cross(direction,east));let inv=0.5/eps;
  let e=${prefix}Field(pos+east*eps);let w=${prefix}Field(pos-east*eps);
  let n=${prefix}Field(pos+north*eps);let s=${prefix}Field(pos-north*eps);
  if(e.y<0.5||w.y<0.5||n.y<0.5||s.y<0.5){return vec4f(0.0);}
  let normal=normalize(east*((e.x-w.x)*inv)+north*((n.x-s.x)*inv)+direction);
  if(!${prefix}SurfaceFinite(normal.x)||!${prefix}SurfaceFinite(normal.y)||!${prefix}SurfaceFinite(normal.z)){return vec4f(0.0);}
  return vec4f(normal,1.0);
}
`;
}
