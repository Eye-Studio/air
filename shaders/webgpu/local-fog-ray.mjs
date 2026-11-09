/** Optional append-only helpers; concatenate after createLocalFogVolumeWGSL().
 * No host ABI/resources. Origin is volume-normalized, direction inverse metres,
 * distances metres, extinction inverse metres. Depth queries clamp to the
 * prepared extent; invalid queries return zero under the baseline limits.
 * This caches crossings and total tau, NOT cumulative quadrature results.
 * The integrating factory owns the explicit preparedView opt-in; calling this
 * generator alone emits helpers but does not select them in any existing pass.
 * Existing factories/callers are deliberately unaffected. GPU A/B is required.
 */
export function createLocalFogRayWGSL({analyticCore=false}={}){
 if(typeof analyticCore!=='boolean')throw TypeError('Explicit analytic fog core capability required');
 const source=`
struct LocalFogRay {
 o:vec3f,
 d:vec3f,
 outer:vec2f,
 interval:vec2f,
 inner:vec2f,
 core:f32,
 extinction:f32,
 total:f32,
};
fn localFogPreparedDepth(ray:LocalFogRay,distance:f32)->f32{
 if(!(distance>=0.0)||!(distance<=1.0e9)){return 0.0;}
 let begin=ray.interval.x;let end=min(distance,ray.interval.y);
 if(!(end>begin)){return 0.0;}
 let a=clamp(ray.inner.x,begin,end);let b=clamp(ray.inner.y,begin,end);
 let integral=localFogSegment(ray.o,ray.d,begin,a,ray.core)+localFogSegment(ray.o,ray.d,a,b,ray.core)+localFogSegment(ray.o,ray.d,b,end,ray.core);
 return max(0.0,integral*ray.extinction);
}
fn prepareLocalFogRay(o:vec3f,d:vec3f,distance:f32,core:f32,extinction:f32)->LocalFogRay{
 var ray:LocalFogRay;
 if(!(distance>=0.0)||!(distance<=1.0e9)||!(core>=0.0)||!(core<1.0)||!(extinction>=0.0)||
   !(extinction<=1.0e6)||!all(abs(o)<vec3f(1.0e12))||!all(abs(d)<vec3f(1.0e6))){return ray;}
 let outer=localFogCrossing(o,d,1.0);let begin=max(0.0,outer.x);let end=min(distance,outer.y);
 ray.outer=outer;
 if(!(end>begin)){return ray;}
 let inner=localFogCrossing(o,d,core);
 ray.o=o;ray.d=d;ray.interval=vec2f(begin,end);
 // Missing/tangent core [0,0] clamps to begin, never a fictitious core span.
 ray.inner=vec2f(clamp(inner.x,begin,end),clamp(inner.y,begin,end));
 ray.core=core;ray.extinction=extinction;
 ray.total=localFogPreparedDepth(ray,distance);
 return ray;
}
fn localFogPreparedTotal(ray:LocalFogRay)->f32{
 return ray.total;
}
`;
 return analyticCore?source.replace('localFogSegment(ray.o,ray.d,a,b,ray.core)','(b-a)'):source;
}
