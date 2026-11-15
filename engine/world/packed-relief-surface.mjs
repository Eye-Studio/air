import {buildPlanetHeightEnvelopes} from './planet-height-envelope.mjs';
import {pointFieldFrameCoordinate} from '../terrain/point-height-field.mjs';
import {assertRegionalReliefPacket,assertPointPairReliefPacket} from '../terrain/relief-source-capability.mjs';

const vector=v=>(Array.isArray(v)||v instanceof Float32Array)&&v.length===3&&Array.from(v).every(Number.isFinite);
const dot=(a,b)=>a.reduce((s,v,k)=>s+v*b[k],0);
const normalize=v=>{const n=Math.hypot(...v);if(!(n>0&&Number.isFinite(n)))throw RangeError('Nonzero finite surface direction required');return v.map(x=>x/n);};
const smooth=x=>{const t=Math.max(0,Math.min(1,x));return t*t*(3-2*t);};
const mix=(a,b,w)=>a*(1-w)+b*w;

/** Owned F64 reference for the packed field graph, not rounded WGSL agreement,
 * a triangle error certificate, or permission to bypass planetary queries. */
export function createPackedReliefSurface(packet){
  if(!(packet instanceof Float32Array)||packet.byteLength>64*1024*1024
    ||(typeof SharedArrayBuffer!=='undefined'&&packet.buffer instanceof SharedArrayBuffer))
    throw TypeError('Bounded unshared Float32 relief packet required');
  const p=new Float32Array(packet);
  if(p[0]===1)assertRegionalReliefPacket(p);else assertPointPairReliefPacket(p);
  const model=buildPlanetHeightEnvelopes(p);
  const version=model.version,w=p[2],h=p[3],actor=version>=3?p[15]:null,camera=version===4?p[actor+37]:null;
  const frames=Object.fromEntries(Object.entries(model.frames).map(([k,f])=>[k,new Float32Array(f)]));
  for(const frame of Object.values(frames))if(!(frame[3]>0&&frame[15]>=1
    &&frame[15]<=Math.min(frame[7]-1,frame[11]-1)/2&&frame[21]>0))
    throw RangeError('Supported point frame radius/blend/projection required');
  if(version===4&&!(Number.isInteger(p[actor+38])&&p[actor+38]>=1&&p[actor+38]<=64))
    throw RangeError('Supported actor moat required');
  const bilinear=(offset,width,height,x,y)=>{
    const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;
    const at=(cx,cy)=>p[offset+Math.max(0,Math.min(height-1,cy))*width+((cx%width)+width)%width];
    return mix(mix(at(ix,iy),at(ix+1,iy),fx),mix(at(ix,iy+1),at(ix+1,iy+1),fx),fy);
  };
  const parentHeight=(lat,lon)=>{
    const lonN=((lon+180)%360+360)%360,x=lonN/360*w-.5,rawY=(90-lat)/180*h-.5;
    const y=Math.max(0,Math.min(h-1,rawY));let value=bilinear(16,w,h,x,y);
    if(rawY<0)value=mix(p[7],value,(rawY+.5)*2);
    if(rawY>h-1)value=mix(p[8],value,(h-.5-rawY)*2);
    if(p[9]!==0){
      const east=((lon+180-p[11]*5)%360+360)%360,north=90-p[12]*5-lat;
      if(east>0&&east<10&&north>0&&north<10){
        const weight=smooth(Math.min(east,10-east)/.5)*smooth(Math.min(north,10-north)/.5);
        value=mix(value,bilinear(p[9],602,602,east*60+.5,north*60+.5),weight);
      }
    }
    return value;
  };
  const point=(name,d,pos)=>{
    if(d===null)return {height:0,weight:0,coordinate:null};
    const f=frames[name],c=pointFieldFrameCoordinate(f,pos),width=f[7],height=f[11];
    if(!c||c[0]<0||c[1]<0||c[0]>width-1||c[1]>height-1)return {height:0,weight:0,coordinate:c};
    return {height:bilinear(p[d+2],width,height,c[0],c[1]),
      weight:smooth(Math.min(c[0],width-1-c[0])/f[15])*smooth(Math.min(c[1],height-1-c[1])/f[15]),coordinate:c};
  };
  return Object.freeze({version,referenceOnly:true,gpuCertified:false,runtimeAdmitted:false,
    samplePosition(position,{cameraPosition,bodyCenter,bodyRadius,cameraHeight}={}){
      if(![position,cameraPosition,bodyCenter].every(vector)||!Number.isFinite(bodyRadius)||bodyRadius<1e5
        ||!Number.isFinite(cameraHeight)||!(bodyRadius+cameraHeight>0))throw RangeError('Finite supported surface frame required');
      for(const f of Object.values(frames))if(f[3]!==bodyRadius)throw RangeError('Point/body radius mismatch');
      const pos=Array.from(position),cam=Array.from(cameraPosition),up=normalize(cam.map((v,k)=>v-bodyCenter[k]));
      const delta=pos.map((v,k)=>v-cam[k]),direction=normalize(delta.map((v,k)=>up[k]*(bodyRadius+cameraHeight)+v));
      const lat=Math.asin(Math.max(-1,Math.min(1,direction[1])))*180/Math.PI,lon=Math.atan2(direction[0],direction[2])*180/Math.PI;
      const parent=parentHeight(lat,lon),a=point('actor',actor,pos),c=point('camera',camera,pos);
      let mask=0;
      if(version===4){
        const f=frames.actor,moat=p[actor+38];
        // Canonical negative projection sentinel is fully outside the actor moat.
        const outside=a.coordinate?.map((v,k)=>Math.min(moat,Math.max(-v,v-f[k===0?7:11]+1,0)));
        mask=outside?smooth(Math.hypot(...outside)/moat):1;
      }
      let height=mix(parent,a.height,a.weight);
      if(version===4)height+=(c.height-parent)*c.weight*mask;
      const vertical=dot(delta,up),tangent=delta.map((v,k)=>v-up[k]*vertical),tt=dot(tangent,tangent),camH=cameraHeight+vertical;
      const altitude=(camH*(2*bodyRadius+camH)+tt)/(Math.sqrt((bodyRadius+camH)**2+tt)+bodyRadius);
      const result={parentHeight:parent,actorHeight:a.height,actorWeight:a.weight,cameraHeight:c.height,cameraWeight:c.weight,
        actorMask:mask,height,altitude,field:altitude-height};
      if(!Object.values(result).every(Number.isFinite))throw RangeError('Surface result overflow');
      return Object.freeze(result);
    }});
}
