import {computeSunBeamTransmission} from './sun-beam-transmission.mjs';

const vector=(v,name)=>{
 const out=Array.isArray(v)?v:['x','y','z'].map(k=>v?.[k]);
 if(out.length!==3||!out.every(Number.isFinite))throw TypeError(`Finite Sun lens ${name} required`);
 return out;
};

/** Camera-to-Sun medium ONLY. Geometry/disc visibility remains the canonical
 * lens shader's policy. Never multiply global solar intensity or scene color.
 * Atmospheric quadrature is evaluated once per view, not per output pixel. */
export function computeSunLensTransmission({view,frame,volume=null}){
 const sun=vector(frame?.sunDir,'direction'),length=Math.hypot(...sun);
 if(!(length>1e-12)||!Number.isFinite(length))throw RangeError('Nonzero Sun lens direction required');
 const direction=sun.map(v=>v/length),result=new Float32Array([1,1,1,0]);
 if(!(frame.enableSun>0.5)){result.fill(0);return result;}
 if(!(frame.enableAtmosphere>0.5))return result;
 const density=frame.atmosphereDensity??1,thickness=frame.atmosphereThickness??1,radius=frame.gravityBodyRadius??0;
 if(![density,thickness,radius].every(Number.isFinite)||density<0||thickness<0||radius<0)throw RangeError('Bounded Sun lens atmosphere required');
 const fog=computeSunBeamTransmission({view,sunDirection:direction,volume}).transmission;
 let column=0;
 if(radius>1&&density>0){
  const camera=vector(view?.camPos,'camera'),center=vector(view?.bodyCenter,'body center');
  let p=camera.map((v,i)=>v-center[i]);
  const radial=Math.hypot(...p);
  if(!(radial>0)||!Number.isFinite(radial))throw RangeError('Sun lens camera must be away from body center');
  p=p.map(v=>v+v/radial*2);
  const shell=radius+Math.max(100000*thickness,.1),b=p.reduce((s,v,i)=>s+v*direction[i],0);
  const c=(Math.hypot(...p)-shell)*(Math.hypot(...p)+shell),discriminant=b*b-c;
  if(discriminant>0){
   const root=Math.sqrt(discriminant),begin=Math.max(0,-b-root),end=-b+root;
   if(end>begin){
    const step=(end-begin)/32;
    for(let i=0;i<32;i++)for(const phase of [.21132486540518713,.7886751345948129]){
     const t=begin+(i+phase)*step;
     const h=Math.max(0,Math.hypot(...p.map((v,k)=>v+direction[k]*t))-radius);
     column+=Math.exp(-h/8500)*(step*.5);
    }
   }
  }
 }
 // Same direct solar spectral extinction as ray-sky's sunViewTransmittance.
 for(let i=0;i<3;i++)result[i]=fog*Math.exp(-([5.802e-6,13.558e-6,33.100e-6][i]+5e-6*.35)*density*column);
 if(!result.every(Number.isFinite))throw RangeError('Sun lens transmission overflow');
 return result;
}
