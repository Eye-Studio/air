
fn localFogProfile(r2:f32,core:f32)->f32{
 let u=clamp((r2-core*core)/(1.0-core*core),0.0,1.0);
 return 1.0-u*u*(3.0-2.0*u);
}
fn localFogCrossing(o:vec3f,d:vec3f,radius:f32)->vec2f{
 let a=dot(d,d);if(!(a>0.0)){return vec2f(0.0);}
 let middle=-dot(o,d)/a;let closest=o+d*middle;
 let inside=radius*radius-dot(closest,closest);
 if(!(inside>0.0)){return vec2f(0.0);}
 let halfLength=sqrt(inside/a);return vec2f(middle-halfLength,middle+halfLength);
}
fn localFogSegment(o:vec3f,d:vec3f,begin:f32,end:f32,core:f32)->f32{
 if(!(end>begin)){return 0.0;}
 let nodes=array<f32,4>(-.8611363115940526,-.3399810435848563,.3399810435848563,.8611363115940526);
 let weights=array<f32,4>(.3478548451374538,.6521451548625461,.6521451548625461,.3478548451374538);
 let halfLength=(end-begin)*.5;let middle=begin+halfLength;var sum=0.0;
 for(var i=0u;i<4u;i++){
   let p=o+d*(middle+halfLength*nodes[i]);sum+=weights[i]*localFogProfile(dot(p,p),core);
 }
 return sum*halfLength;
}
fn localFogOpticalDepth(o:vec3f,d:vec3f,distance:f32,core:f32,extinction:f32)->f32{
 if(!(distance>=0.0)||!(distance<=1.0e9)||!(core>=0.0)||!(core<1.0)||!(extinction>=0.0)||
   !(extinction<=1.0e6)||!all(abs(o)<vec3f(1.0e12))||!all(abs(d)<vec3f(1.0e6))){return 0.0;}
 let outer=localFogCrossing(o,d,1.0);let begin=max(0.0,outer.x);let end=min(distance,outer.y);
 if(!(end>begin)){return 0.0;}
 let inner=localFogCrossing(o,d,core);
 let a=clamp(inner.x,begin,end);let b=clamp(inner.y,begin,end);
 // A missing/tangent core returns [0,0]; splitting at begin is harmless.
 let integral=localFogSegment(o,d,begin,a,core)+localFogSegment(o,d,a,b,core)+localFogSegment(o,d,b,end,core);
 return max(0.0,integral*extinction);
}

fn localFogPhase(mu:f32)->f32{
 let g=0.65;
 return 0.07957747154594767*(1.0-g*g)/pow(max(1.0+g*g-2.0*g*clamp(mu,-1.0,1.0),0.001),1.5);
}
fn localFogAirSun(altitude:f32)->vec3f{
 // Sea-level plane-parallel approximation of the engine's Rayleigh+Mie column.
 let column=8500.0/max(altitude,0.04);
 return exp(-vec3f(10.802e-6,18.558e-6,38.100e-6)*column);
}
fn localFogScatter(o:vec3f,d:vec3f,distance:f32,core:f32,extinction:f32,
 sun:vec3f,intensity:f32,altitude:f32,mu:f32)->vec3f{
 if(!(intensity>0.0)||!(extinction>0.0)){return vec3f(0.0);}
 let tau=localFogOpticalDepth(o,d,distance,core,extinction);
 if(!(tau>0.0)){return vec3f(0.0);}
 // Relative engine irradiance, identical to solarIrradiance in ray-header.js.
 let irradiance=intensity*(0.06*3.141592653589793);
 let air=localFogAirSun(altitude);
 let daylight=smoothstep(-0.10,0.04,altitude);
 // Isotropic one-scatter sky boundary estimate, not an atmosphere LUT.
 let sky=irradiance*(vec3f(1.0)-air)*(0.5/3.141592653589793)*daylight;
 var result=sky*(1.0-exp(-tau));
 if(!(altitude>0.0)){return result;}
 let interval=localFogCrossing(o,d,1.0);
 let begin=max(0.0,interval.x);let end=min(distance,interval.y);
 let beam=air*irradiance*localFogPhase(mu);
 var previous=1.0;
 // Exact view-opacity weights avoid over-brightening thick segments. Only the
 // incident solar transmittance is approximated at eight segment midpoints.
 for(var i=0u;i<8u;i++){
   let a=mix(begin,end,f32(i)/8.0);let b=mix(begin,end,f32(i+1u)/8.0);
   let next=exp(-localFogOpticalDepth(o,d,b,core,extinction));
   let sample=o+d*((a+b)*0.5);
   let sunlight=exp(-localFogOpticalDepth(sample,sun,1.0e7,core,extinction));
   result+=beam*sunlight*max(0.0,previous-next);previous=next;
 }
 return result;
}

struct Probe { origin:vec4f, direction:vec4f, sun:vec4f, settings:vec4f, angle:vec4f, }
@group(0) @binding(0) var<storage,read> probes:array<Probe>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=arrayLength(&probes)){return;}let p=probes[gid.x];
 results[gid.x]=vec4f(localFogScatter(p.origin.xyz,p.direction.xyz,p.settings.x,p.settings.y,p.settings.z,
 p.sun.xyz,p.sun.w,p.settings.w,p.angle.x),1.0);
}