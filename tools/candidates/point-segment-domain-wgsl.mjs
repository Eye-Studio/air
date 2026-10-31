/** Diagnostic GPU projection enclosure, not a production skip certificate.
 * Fixed f32 allowances below are tested models, not a portable trig proof.
 */
export const POINT_SEGMENT_DOMAIN_WGSL = `
fn pointSegmentScale(a:vec2f,s:f32)->vec2f{
 let p=a*s;return vec2f(min(p.x,p.y),max(p.x,p.y));
}
fn pointSegmentPad(a:vec2f)->vec2f{
 let e=max(max(abs(a.x),abs(a.y)),1.0)*0.000003814697265625;
 return a+vec2f(-e,e);
}
fn pointSegmentDot(axis:vec3f,a:vec3f,b:vec3f,error:f32,offset:f32)->vec2f{
 let endpoints=vec2f(dot(a,axis),dot(b,axis));
 let scale=max(dot(abs(a),abs(axis)),dot(abs(b),abs(axis)))+abs(offset)+1.0;
 let e=error*length(axis)+scale*0.000003814697265625;
 return vec2f(min(endpoints.x,endpoints.y),max(endpoints.x,endpoints.y))+vec2f(offset-e,offset+e);
}
fn pointSegmentAngle(y:vec2f,x:vec2f)->vec2f{
 let a=vec4f(atan2(y.x,x.x),atan2(y.x,x.y),atan2(y.y,x.x),atan2(y.y,x.y));
 return vec2f(min(min(a.x,a.y),min(a.z,a.w)),max(max(a.x,a.y),max(a.z,a.w)));
}
fn pointSegmentCoordinateRange(frame:PointHeightFrame,start:vec3f,end:vec3f,error:f32)->vec4f{
 let unknown=vec4f(1e30,-1e30,1e30,-1e30);
 let a=start-frame.anchor.xyz;let b=end-frame.anchor.xyz;
 if(!(error>=0.0&&error<=1000000.0&&frame.anchor.w>0.0&&frame.anchor.w<=1e9)
   ||any(abs(a)>vec3f(2e6))||any(abs(b)>vec3f(2e6))
   ||!(length(frame.east.xyz)<=2.0&&length(frame.north.xyz)<=2.0&&length(frame.up.xyz)<=2.0)){
   return unknown;
 }
 let x=pointSegmentDot(frame.east.xyz,a,b,error,0.0);
 let y=pointSegmentDot(frame.north.xyz,a,b,error,0.0);
 let z=pointSegmentDot(frame.up.xyz,a,b,error,frame.anchor.w);
 let s=frame.projection.x;let c=frame.projection.y;
 if(!(abs(s)<=1.0&&abs(c)<=1.0)){return unknown;}
 let cz=pointSegmentScale(z,c);let sy=pointSegmentScale(y,s);
 let h=pointSegmentPad(vec2f(cz.x-sy.y,cz.y-sy.x));
 if(!(h.x>0.0)){return unknown;}
 var lowX=min(abs(x.x),abs(x.y));
 if(x.x<=0.0&&x.y>=0.0){lowX=0.0;}
 let highX=max(abs(x.x),abs(x.y));
 let rawCorrection=vec2f(lowX*lowX/(length(vec2f(h.y,lowX))+h.y),
   highX*highX/(length(vec2f(h.x,highX))+h.x));
 let correction=max(vec2f(0.0),pointSegmentPad(rawCorrection));
 let sc=pointSegmentScale(correction,s);let cc=pointSegmentScale(correction,c);
 let correctedY=pointSegmentPad(vec2f(y.x-sc.y,y.y-sc.x));
 let correctedZ=pointSegmentPad(vec2f(z.x+cc.x,z.y+cc.y));
 if(!(correctedZ.x>0.0)){return unknown;}
 let longitude=pointSegmentScale(pointSegmentAngle(x,h),frame.grid.z)+vec2f(frame.grid.x);
 let latitude=pointSegmentScale(pointSegmentAngle(correctedY,correctedZ),frame.grid.w)+vec2f(frame.grid.y);
 // Empirical diagnostic allowance in node coordinates, kept visible rather
 // than silently claiming the transcendental operations are exact.
 let xr=pointSegmentPad(longitude)+vec2f(-0.01,0.01);
 let yr=pointSegmentPad(latitude)+vec2f(-0.01,0.01);
 return vec4f(xr,yr);
}
`;
