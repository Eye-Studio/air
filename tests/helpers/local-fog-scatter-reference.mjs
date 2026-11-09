import {localFogOpticalDepth} from '../../engine/world/local-fog-volume.mjs';

// Independent double-precision oracle. More steps are useful to quantify the
// shader's bounded midpoint-source approximation, not to disguise it as exact.
export function fogScatterReference(volume,origin,direction,distance,sun,intensity,{steps=8}={}){
 const sigma=volume.extinction,altitude=volume.axes[1].reduce((s,v,k)=>s+v*sun[k],0);
 const tau=localFogOpticalDepth(volume,origin,direction,distance);
 if(!(intensity>0&&sigma>0&&tau>0))return[0,0,0];
 const energy=intensity*.06*Math.PI;
 const air=[10.802e-6,18.558e-6,38.1e-6].map(b=>Math.exp(-b*8500/Math.max(altitude,.04)));
 const u=Math.max(0,Math.min(1,(altitude+.1)/.14)),daylight=u*u*(3-2*u);
 const result=air.map(a=>energy*(1-a)*(.5/Math.PI)*daylight*(1-Math.exp(-tau)));
 if(altitude<=0)return result;
 const delta=origin.map((v,k)=>v-volume.center[k]);
 const o=volume.axes.map((axis,k)=>axis.reduce((s,v,i)=>s+v*delta[i],0)/volume.radii[k]);
 const d=volume.axes.map((axis,k)=>axis.reduce((s,v,i)=>s+v*direction[i],0)/volume.radii[k]);
 const a=d.reduce((s,v)=>s+v*v,0),middle=-o.reduce((s,v,k)=>s+v*d[k],0)/a;
 const q=o.map((v,k)=>v+d[k]*middle),inside=1-q.reduce((s,v)=>s+v*v,0);
 if(inside<=0)return[0,0,0];
 const half=Math.sqrt(inside/a),begin=Math.max(0,middle-half),end=Math.min(distance,middle+half);
 const mu=direction.reduce((s,v,k)=>s+v*sun[k],0),g=.65;
 const phase=(1-g*g)/(4*Math.PI*Math.pow(Math.max(.001,1+g*g-2*g*mu),1.5));
 let previous=1;
 for(let i=0;i<steps;i++){
  const left=begin+(end-begin)*i/steps,right=begin+(end-begin)*(i+1)/steps;
  const next=Math.exp(-localFogOpticalDepth(volume,origin,direction,right));
  const p=origin.map((v,k)=>v+direction[k]*(left+right)*.5);
  const sunT=Math.exp(-localFogOpticalDepth(volume,p,sun,1e7));
  for(let k=0;k<3;k++)result[k]+=air[k]*energy*phase*sunT*Math.max(0,previous-next);
  previous=next;
 }
 return result;
}
