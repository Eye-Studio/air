/** Diagnostic complete interval constructor. Its f32 geometric/transcendental
 * allowances are empirical; no production root solver may consume it yet.
 */
export const MIXED_SEGMENT_INTERVAL_WGSL = `
struct MixedSegmentInterval{field:vec2f,radial:vec2f,weight:vec2f,valid:f32}
fn mixedSegmentFinite(value:f32)->bool{
 return (bitcast<u32>(value)&0x7f800000u)!=0x7f800000u;
}
fn mixedSegmentOrdered(value:vec2f)->bool{
 return mixedSegmentFinite(value.x)&&mixedSegmentFinite(value.y)&&value.x<=value.y;
}
fn mixedSegmentPad(a:vec2f)->vec2f{
 let e=max(max(abs(a.x),abs(a.y)),1.0)*0.00000762939453125+0.001;
 return a+vec2f(-e,e);
}
fn mixedSegmentWeightAxis(a:vec2f,last:f32,blend:f32)->vec2f{
 let edges=min(a,vec2f(last)-a);
 let lower=min(edges.x,edges.y);
 var upper=max(edges.x,edges.y);
 if(a.x<=last*0.5&&a.y>=last*0.5){upper=last*0.5;}
 return smoothstep(vec2f(0.0),vec2f(blend),vec2f(lower,upper));
}
fn mixedSegmentBounds(start:vec3f,end:vec3f,error:f32)->MixedSegmentInterval{
 let unknown=MixedSegmentInterval(vec2f(1e30,-1e30),vec2f(0.0),vec2f(0.0),0.0);
 if(!globalReliefEnabled()||globalRelief[0]!=3.0||globalReliefParentVersion()!=1.0
   ||globalRelief[9]<=0.0||globalRelief[10]!=602.0
   ||arrayLength(&heightAncestorLevels)<2u||!(error>=0.0&&error<=1000000.0)){return unknown;}
 let R=uGravityBodyRadius();let delta=end-start;let distance=length(delta);
 if(!(R>1000.0&&R<1e9&&distance>0.0&&distance<1000000.0)){return unknown;}
 let direction=globalReliefDirection(start);
 let altitude=globalReliefRadialAltitude(start);
 // Convex norm support plane supplies the lower radial bound; upper bound
 // uses norm's Lipschitz property. Fixed margins remain a diagnostic model.
 let radial=mixedSegmentPad(vec2f(altitude+min(0.0,dot(direction,delta))-error,
   altitude+distance+error));
 let lowerRadius=R+radial.x;
 if(!(lowerRadius>1000.0)){return unknown;}
 let angular=(distance+2.0*error)/lowerRadius+0.00001;
 let ll=globalReliefLatLon(direction);
 let maxLatitude=abs(radians(ll.x))+angular;
 if(!(maxLatitude<1.4)){return unknown;}
 let spread=degrees(vec2f(angular/max(0.0001,cos(maxLatitude)),angular));
 let coordinate=globalReliefFineCoordinate(ll.x,ll.y);
 let low=coordinate-spread;let high=coordinate+spread;
 if(any(low<=vec2f(0.5))||any(high>=vec2f(9.5))){return unknown;}
 let first=vec2u(floor(low*60.0+vec2f(0.5)));
 let last=vec2u(floor(high*60.0+vec2f(0.5)))+vec2u(1u);
 let parentTree=heightAncestorLevels[0];
 if(parentTree.z!=601u||parentTree.w!=601u){return unknown;}
 let parent=heightRangeAncestor(parentTree,vec4u(first,last));
 if(parent.z<0.5){return unknown;}
 let parentHeight=mixedSegmentPad(parent.xy);
 let frame=globalReliefPointFrame();
 if(!(frame.up.w>=1.0)){return unknown;}
 let coords=pointSegmentCoordinateRange(frame,start,end,error);
 if(!(coords.x<=coords.y&&coords.z<=coords.w)){return unknown;}
 let maximum=vec2f(frame.east.w,frame.north.w)-vec2f(1.0);
 var weight=vec2f(0.0);var actorHeight=vec2f(0.0);
 if(coords.y>=0.0&&coords.x<=maximum.x&&coords.w>=0.0&&coords.z<=maximum.y){
   let pointTree=heightAncestorLevels[1];
   if(pointTree.z!=u32(maximum.x)||pointTree.w!=u32(maximum.y)){return unknown;}
   let a=vec2u(min(maximum-vec2f(1.0),floor(max(vec2f(0.0),coords.xz))));
   let b=vec2u(min(maximum,floor(min(maximum,coords.yw))+vec2f(1.0)));
   let actor=heightRangeAncestor(pointTree,vec4u(a,b));
   if(actor.z<0.5){return unknown;}
   actorHeight=mixedSegmentPad(actor.xy);
   let wx=mixedSegmentWeightAxis(coords.xy,maximum.x,frame.up.w);
   let wy=mixedSegmentWeightAxis(coords.zw,maximum.y,frame.up.w);
   weight=clamp(wx*wy+vec2f(-0.00001,0.00001),vec2f(0.0),vec2f(1.0));
   if(coords.x<0.0||coords.y>maximum.x||coords.z<0.0||coords.w>maximum.y){
     actorHeight=vec2f(min(0.0,actorHeight.x),max(0.0,actorHeight.y));
   }
 }
 let h0=mix(parentHeight,actorHeight,vec2f(weight.x));
 let h1=mix(parentHeight,actorHeight,vec2f(weight.y));
 let height=mixedSegmentPad(vec2f(min(h0.x,h1.x),max(h0.y,h1.y)));
 let field=mixedSegmentPad(vec2f(radial.x-height.y,radial.y-height.x));
 if(!mixedSegmentOrdered(field)||!mixedSegmentOrdered(radial)||!mixedSegmentOrdered(weight)
   ||any(weight<vec2f(0.0))||any(weight>vec2f(1.0))){return unknown;}
 return MixedSegmentInterval(field,radial,weight,1.0);
}
`;
