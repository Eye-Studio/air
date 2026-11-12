import * as f from './f64-reference-interval.mjs';
const flags={gpuCertified:false,runtimeAdmitted:false,sourceAuthenticated:false};
const unknown=reason=>Object.freeze({status:'unknown',reason,...flags});
const read=x=>f.interval(x?.min,x?.max);
const add=(a,b)=>({value:f.add(a.value,b.value),speed:f.add(a.speed,b.speed)});
const sub=(a,b)=>({value:f.sub(a.value,b.value),speed:f.sub(a.speed,b.speed)});
const mul=(a,b)=>({value:f.mul(a.value,b.value),speed:f.add(f.mul(a.speed,b.value),f.mul(a.value,b.speed))});

/** Algebraic v4 height composition only. Matching parameter domains are necessary
 * but NOT proof that callers supplied the same ray or source generation.
 */
export function boundComposedHeightReferenceMotion({parent,actor,camera,mask}={}){
  try{
    const parts=[parent,actor,camera,mask];
    if(parts.some(x=>x?.status!=='bounded'))return unknown('Every component must be bounded');
    const domain=read(parent.parameterDomain);
    if(parts.some(x=>x.parameterDomain?.min!==domain.min||x.parameterDomain?.max!==domain.max))
      return unknown('Component parameter domains differ');
    const jet=(x,value,speed)=>({value:read(x[value]),speed:read(x[speed])});
    const p=jet(parent,'referenceHeight','referenceHeightSpeed');
    const a=jet(actor,'referenceHeight','referenceHeightSpeed');
    const c=jet(camera,'referenceHeight','referenceHeightSpeed');
    const aw=jet(actor,'referenceWeight','referenceWeightSpeed');
    const cw=jet(camera,'referenceWeight','referenceWeightSpeed');
    const m=jet(mask,'referenceMask','referenceMaskSpeed');
    if([aw,cw,m].some(x=>x.value.min<0||x.value.max>1))return unknown('Reference weights outside unit interval');
    const exact=(range,value)=>range.min===value&&range.max===value;
    const actorOnly=exact(aw.value,1)&&exact(aw.speed,0)&&exact(m.value,0)&&exact(m.speed,0);
    const remainingRaw=f.sub(f.interval(1,1),aw.value);
    const remaining={value:f.interval(Math.max(0,remainingRaw.min),Math.min(1,remainingRaw.max)),
      speed:f.interval(-aw.speed.max,-aw.speed.min)};
    const base=aw.value.min>=.5?add(a,mul(sub(p,a),remaining)):add(p,mul(sub(a,p),aw));
    // Real mix is multiaffine: independent interval extrema occur at corners.
    // Keep its rate chain separate from the tighter value enclosure.
    let mixMin=Infinity,mixMax=-Infinity;
    for(const pv of [p.value.min,p.value.max])for(const av of [a.value.min,a.value.max])
      for(const weight of [aw.value.min,aw.value.max]){
        const w=f.interval(weight,weight),pp=f.interval(pv,pv),aa=f.interval(av,av);
        const v=weight>=.5?f.add(aa,f.mul(f.sub(pp,aa),f.sub(f.interval(1,1),w)))
          :f.add(pp,f.mul(f.sub(aa,pp),w));
        mixMin=Math.min(mixMin,v.min);mixMax=Math.max(mixMax,v.max);
      }
    base.value=f.interval(mixMin,mixMax);
    const noCamera=exact(m.value,0)&&exact(m.speed,0);
    // Camera correction subtracts the ORIGINAL parent, not actor-mixed height.
    // Exact REAL identity only; not a reassociation of rounded WGSL.
    const height=actorOnly?a:noCamera?base:add(base,mul(mul(sub(c,p),cw),m));
    return Object.freeze({status:'bounded',referenceHeight:height.value,
      referenceHeightSpeed:height.speed,parameterDomain:domain,
      referenceIdentity:actorOnly?'opaque-actor':'full-polynomial',...flags,
      scope:'v4 algebra only; caller must authenticate ray/source graph and error/normal/root contracts'});
  }catch(error){if(!(error instanceof RangeError))throw error;return unknown(error.message);}
}
