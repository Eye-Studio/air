import { f32IntervalCoreWgsl } from './f32-interval-core.mjs';

/** OFF routing component. Domains mean uploaded F32 plane coefficients, NOT
 * original F64 geography or equivalence to any scalar/mesh surface. */
export const STATIC_SURFACE_DOMAIN_WGSL = f32IntervalCoreWgsl + `
struct StaticSurfaceDomainRange {
  outer: vec2f, inner: vec2f, status: u32,
}
fn staticDomainUnknown() -> StaticSurfaceDomainRange {
  return StaticSurfaceDomainRange(vec2f(0.0), vec2f(0.0), 0u);
}
fn staticDomainDot(axis:vec3f, x:vec2f, y:vec2f, z:vec2f) -> vec2f {
  return airIvDot3(airIvPoint(axis.x),airIvPoint(axis.y),airIvPoint(axis.z),x,y,z);
}
// status0 UNKNOWN: retain whole fallback;1 DISJOINT;2 bounded overlap.
// Even status2 is NOT permission to replace a different surface representation.
fn staticSurfaceDomainRange(ro:vec3f, rd:vec3f, minimum:f32, maximum:f32,
  center:vec3f, axis0:vec3f, axis1:vec3f, axis2:vec3f, extent:vec3f) -> StaticSurfaceDomainRange {
  if (!airIvFinite(minimum) || !airIvFinite(maximum) || minimum < 0.0 || maximum <= minimum) { return staticDomainUnknown(); }
  let x=airIvSub(airIvPoint(ro.x),airIvPoint(center.x));
  let y=airIvSub(airIvPoint(ro.y),airIvPoint(center.y));
  let z=airIvSub(airIvPoint(ro.z),airIvPoint(center.z));
  let dx=airIvPoint(rd.x); let dy=airIvPoint(rd.y); let dz=airIvPoint(rd.z);
  var outer=vec2f(minimum,maximum); var inner=outer;
  let axes=array<vec3f,3>(axis0,axis1,axis2);
  for(var i=0u;i<3u;i++) {
    if (!airIvFinite(extent[i]) || extent[i]<=0.0) { return staticDomainUnknown(); }
    let o=staticDomainDot(axes[i],x,y,z);
    let d=staticDomainDot(axes[i],dx,dy,dz);
    if (!airIvValid(o) || !airIvValid(d)) { return staticDomainUnknown(); }
    if (d.x<=0.0 && d.y>=0.0) {
      let swept=airIvAdd(o,airIvMul(d,vec2f(minimum,maximum)));
      if (!airIvValid(swept)) { return staticDomainUnknown(); }
      if (swept.y < -extent[i] || swept.x > extent[i]) {
        return StaticSurfaceDomainRange(vec2f(0.0),vec2f(0.0),1u);
      }
      if (swept.x >= -extent[i] && swept.y <= extent[i]) { continue; }
      return staticDomainUnknown();
    }
    let lower=airIvDiv(airIvSub(airIvPoint(-extent[i]),o),d);
    let upper=airIvDiv(airIvSub(airIvPoint(extent[i]),o),d);
    if (!airIvValid(lower) || !airIvValid(upper)) { return staticDomainUnknown(); }
    let entry=select(upper,lower,d.x>0.0);
    let exit=select(lower,upper,d.x>0.0);
    outer=vec2f(max(outer.x,entry.x),min(outer.y,exit.y));
    inner=vec2f(max(inner.x,entry.y),min(inner.y,exit.x));
    if (outer.x>outer.y) { return StaticSurfaceDomainRange(vec2f(0.0),vec2f(0.0),1u); }
  }
  if (inner.x>=inner.y) { return staticDomainUnknown(); }
  return StaticSurfaceDomainRange(outer,inner,2u);
}
`;
