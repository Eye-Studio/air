import {createPackedReliefTileSampler} from './packed-relief-tile-sampler.mjs';

class BudgetStop extends Error {}
const edge=(a,b)=>a<b?a+':'+b:b+':'+a;
const weights=[[1/3,1/3,1/3]];
for(let a=0;a<=4;a++)for(let b=0;b<=4-a;b++){
  const c=4-a-b;if(Math.max(a,b,c)<4)weights.push([a/4,b/4,c/4]);
}
for(const w of weights)Object.freeze(w);Object.freeze(weights);

/** OFF local red/green preparation. Edge splits propagate to every incident
 * triangle. Finite sample acceptance is NOT continuous-error certification. */
export function prepareAdaptivePackedReliefTile({surface,frame,latitude,longitude,initialSegments=8,
  targetErrorMeters=.05,maxTriangles=32768,maxSampleCalls=250000,maxRounds=8,
  maxIterations=12,tolerance=1e-4,maxLocalMeters=65536,triangleErrorLimit=null,diagnosticLimit=0,
  initialParameters=null}={}){
  if(!Number.isSafeInteger(diagnosticLimit)||diagnosticLimit<0||diagnosticLimit>64)
    throw RangeError('Diagnostic limit must be 0..64');
  if(triangleErrorLimit!==null&&typeof triangleErrorLimit!=='function')throw TypeError('Explicit local triangle error policy required');
  if(triangleErrorLimit?.viewKey!==undefined&&(typeof triangleErrorLimit.viewKey!=='string'||triangleErrorLimit.viewKey.length>4096))
    throw TypeError('Bounded local error policy identity required');
  if(!Number.isSafeInteger(initialSegments)||initialSegments<1||initialSegments>128
    ||(initialSegments&(initialSegments-1))!==0||!Number.isSafeInteger(maxTriangles)
    ||maxTriangles<2*initialSegments*initialSegments||maxTriangles>131072
    ||!Number.isSafeInteger(maxSampleCalls)||maxSampleCalls<1||maxSampleCalls>2000000
    ||!Number.isSafeInteger(maxRounds)||maxRounds<1||maxRounds>16
    ||!Number.isFinite(targetErrorMeters)||targetErrorMeters<1e-4||targetErrorMeters>100||tolerance>targetErrorMeters)
    throw RangeError('Bounded adaptive geometry policy required');
  if(typeof surface?.samplePosition!=='function'||surface.referenceOnly!==true||surface.runtimeAdmitted!==false)
    throw TypeError('Explicit reference surface required');
  let seed=null;
  if(initialParameters!==null){
    seed={};
    for(const axis of ['u','v']){
      const knots=initialParameters?.[axis];
      if(!Array.isArray(knots)||knots.length!==initialSegments+1||knots[0]!==0||knots.at(-1)!==1
        ||!knots.every((value,i)=>Number.isFinite(value)&&(!i||value>knots[i-1])))
        throw RangeError('Strict normalized seed knots matching initial segments required');
      seed[axis]=knots.slice();
    }
  }
  const sample=surface.samplePosition.bind(surface),trainingTarget=Math.max(tolerance,targetErrorMeters*.8);
  let calls=0,sampler,validation=null,edgeCacheHits=0;
  const vertices=[],triErrors=new Map(),triLimits=new Map(),edgeValues=new Map(),midpoints=new Map(),parameters=new Map(),rounds=[];let triangles=[],unresolved=[];
  const result=(status,reason,tile=null)=>Object.freeze({status,reason,tile,rounds:Object.freeze(rounds.map(Object.freeze)),
    totalSampleCalls:calls,targetErrorMeters,trainingTargetErrorMeters:trainingTarget,validation,edgeCacheHits,
    ...(seed?{initialParameterKey:'terrain-seed-v1:'+JSON.stringify([seed.u,seed.v])}:{}),
    ...(triangleErrorLimit?{errorPolicy:'triangle-local',...(triangleErrorLimit.viewKey?{errorPolicyKey:triangleErrorLimit.viewKey}:{})}:{}),
    ...(diagnosticLimit?{unresolved:Object.freeze(unresolved)}:{}),
    referenceOnly:true,runtimeAdmitted:false,gpuCertified:false,interiorErrorCertified:false});
  function vertex(u,v){
    const key=u+':'+v;if(parameters.has(key))return parameters.get(key);
    if(vertices.length>=65536)throw new BudgetStop('vertices');
    const index=vertices.length,p=sampler.sample(u,v);vertices.push({u,v,p});parameters.set(key,index);return index;
  }
  function midpoint(a,b){
    const key=edge(a,b);if(!midpoints.has(key))midpoints.set(key,vertex((vertices[a].u+vertices[b].u)/2,(vertices[a].v+vertices[b].v)/2));
    return midpoints.get(key);
  }
  const triKey=t=>t.join(',');
  function limit(t){
    if(!triangleErrorLimit)return targetErrorMeters;
    const key=triKey(t);if(triLimits.has(key))return triLimits.get(key);
    const value=triangleErrorLimit({triangle:Object.freeze(t.map(i=>Object.freeze(vertices[i].p.slice()))),frame:sampler.frame});
    if(!Number.isFinite(value)||value<tolerance||value>100)throw RangeError('Bounded local triangle error required');
    triLimits.set(key,value);return value;
  }
  function error(t){
    const key=triKey(t);if(triErrors.has(key))return triErrors.get(key);
    let maximum=0;
    const threshold=triangleErrorLimit?Math.max(tolerance,limit(t)*.8):trainingTarget;
    for(const w of weights){
      const endpoints=t.map((id,k)=>[id,w[k]]).filter(p=>p[1]!==0).sort((a,b)=>a[0]-b[0]);
      let value;
      if(endpoints.length===2){
        const [[a],[b,fraction]]=endpoints,key=edge(a,b)+':'+fraction;
        if(edgeValues.has(key)){value=edgeValues.get(key);edgeCacheHits++;}
        else{const p=vertices[a].p.map((v,k)=>v*(1-fraction)+vertices[b].p[k]*fraction);value=Math.abs(sampler.residual(p));edgeValues.set(key,value);}
      }else{
        const p=[0,1,2].map(k=>vertices[t[0]].p[k]*w[0]+vertices[t[1]].p[k]*w[1]+vertices[t[2]].p[k]*w[2]);
        value=Math.abs(sampler.residual(p));
      }
      maximum=Math.max(maximum,value);
      // Failed triangles are split anyway; only accepted triangles need the
      // complete stencil. Cached unchanged triangles retain their full result.
      if(maximum>threshold)break;
    }
    triErrors.set(key,maximum);return maximum;
  }
  function finish(maximum){
    const positions=new Float64Array(vertices.flatMap(v=>v.p)),normals=new Float32Array(vertices.length*3);
    const sums=new Float64Array(normals.length),uvs=new Float32Array(vertices.length*2),uv=new Float64Array(uvs.length);
    const indices=new Uint32Array(triangles.flat());
    for(let i=0;i<vertices.length;i++){
      const {u,v}=vertices[i];uv.set([u,v],i*2);
      uvs[i*2]=(sampler.longitude[0]+(sampler.longitude[1]-sampler.longitude[0])*u+180)/360;
      uvs[i*2+1]=(90-sampler.latitude[1]+(sampler.latitude[1]-sampler.latitude[0])*v)/180;
    }
    for(const [a,b,c]of triangles){
      const p=vertices[a].p,q=vertices[b].p,r=vertices[c].p,u=q.map((v,k)=>v-p[k]),v=r.map((v,k)=>v-p[k]);
      const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
      if(!(Math.hypot(...n)>0))throw RangeError('Collapsed adaptive triangle');
      for(const id of [a,b,c])for(let k=0;k<3;k++)sums[id*3+k]+=n[k];
    }
    for(let i=0;i<vertices.length;i++){
      const length=Math.hypot(...sums.subarray(i*3,i*3+3));if(!(length>0&&Number.isFinite(length)))throw RangeError('Invalid adaptive normal');
      for(let k=0;k<3;k++)normals[i*3+k]=sums[i*3+k]/length;
    }
    let holdoutMax=0,aboveTarget=0,maxNormalizedResidual=0;
    for(const t of triangles)for(const w of [[.2,.2,.6],[.2,.6,.2],[.6,.2,.2]]){
      const p=[0,1,2].map(k=>w.reduce((sum,v,j)=>sum+v*vertices[t[j]].p[k],0));
      const value=Math.abs(sampler.residual(p)),target=limit(t);holdoutMax=Math.max(holdoutMax,value);
      maxNormalizedResidual=Math.max(maxNormalizedResidual,value/target);if(value>target)aboveTarget++;
    }
    validation=Object.freeze({stencil:'three-offset-interior',samples:triangles.length*3,maxResidualMeters:holdoutMax,aboveTarget,
      ...(triangleErrorLimit?{maxNormalizedResidual}: {})});
    if(aboveTarget)return null;
    const localLimits=triangleErrorLimit?Float64Array.from(triangles,limit):null;
    return Object.freeze({mesh:{positions,normals,uvs,indices},parameterCoordinates:uv,frame:sampler.frame,
      ...(localLimits?{triangleErrorLimits:localLimits}:{}),
      metadata:Object.freeze({...sampler.statistics(),vertexCount:vertices.length,triangleCount:triangles.length,
        maxSampledInteriorResidualMeters:maximum,holdoutMaxResidualMeters:holdoutMax,
        interiorStencil:'centroid-quarter-grid',interiorSamplesPerAcceptedTriangle:weights.length,metersPerUnit:1,
        ...(triangleErrorLimit?{errorPolicy:'triangle-local',minimumErrorLimitMeters:localLimits.reduce((a,b)=>Math.min(a,b),Infinity),
          maximumErrorLimitMeters:localLimits.reduce((a,b)=>Math.max(a,b),0),minimumLimitTriangles:localLimits.filter(v=>v===targetErrorMeters).length}:{}),
        referenceOnly:true,runtimeAdmitted:false,gpuCertified:false,interiorErrorCertified:false,
        scope:'Conforming in-tile red/green mesh and finite field samples only; no adjacent-tile, continuous-error, root or physics certificate.'})});
  }
  try{
    sampler=createPackedReliefTileSampler({surface:{referenceOnly:true,runtimeAdmitted:false,samplePosition(p,f){
      if(calls>=maxSampleCalls)throw new BudgetStop('sample-calls');calls++;return sample(p,f);
    }},frame,latitude,longitude,maxIterations,tolerance,maxLocalMeters});
    const n=initialSegments,grid=[];
    for(let y=0;y<=n;y++)for(let x=0;x<=n;x++)grid.push(vertex(seed?seed.u[x]:x/n,seed?seed.v[y]:y/n));
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){
      const a=grid[y*(n+1)+x],b=grid[y*(n+1)+x+1],c=grid[(y+1)*(n+1)+x],d=grid[(y+1)*(n+1)+x+1];triangles.push([a,c,b],[b,c,d]);
    }
    for(let round=0;round<maxRounds;round++){
      unresolved=[];
      let maximum=0,bad=0;const split=new Set();
      for(const t of triangles){
        const value=error(t);maximum=Math.max(maximum,value);
        if(value>(triangleErrorLimit?Math.max(tolerance,limit(t)*.8):trainingTarget)){
          bad++;
          if(unresolved.length<diagnosticLimit)unresolved.push(Object.freeze({
            round,observedResidualMeters:value,errorLimitMeters:limit(t),
            parameters:Object.freeze(t.map(i=>Object.freeze([vertices[i].u,vertices[i].v]))),
            positions:Object.freeze(t.map(i=>Object.freeze(vertices[i].p.slice()))),
          }));
          for(let k=0;k<3;k++)split.add(edge(t[k],t[(k+1)%3]));
        }
      }
      rounds.push({round,triangleCount:triangles.length,vertexCount:vertices.length,badTriangles:bad,maxResidualMeters:maximum,totalSampleCalls:calls});
      if(bad===0){const tile=finish(maximum);return result(tile?(triangleErrorLimit?'sampled-local-target-met':'sampled-target-met'):'validation-failed',tile?null:'holdout',tile);}
      if(round===maxRounds-1)return result('budget-exhausted','rounds');
      let count=0;
      for(const t of triangles)count+=1+[0,1,2].filter(k=>split.has(edge(t[k],t[(k+1)%3]))).length;
      if(count>maxTriangles)return result('budget-exhausted','triangles');
      const next=[];
      for(const t of triangles){
        const flags=[0,1,2].map(k=>split.has(edge(t[k],t[(k+1)%3]))),amount=flags.filter(Boolean).length;
        if(amount===0){next.push(t);continue;}triErrors.delete(triKey(t));
        triLimits.delete(triKey(t));
        if(amount===3){
          const [a,b,c]=t,ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a);next.push([a,ab,ca],[ab,b,bc],[ca,bc,c],[ab,bc,ca]);
        }else{
          const j=amount===1?flags.indexOf(true):[0,1,2].find(k=>flags[k]&&flags[(k+1)%3]);
          const a=t[j],b=t[(j+1)%3],c=t[(j+2)%3],ab=midpoint(a,b);
          if(amount===1)next.push([a,ab,c],[ab,b,c]);
          else{const bc=midpoint(b,c);next.push([a,ab,c],[ab,bc,c],[ab,b,bc]);}
        }
      }
      triangles=next;
    }
  }catch(error){if(!(error instanceof BudgetStop))throw error;return result('budget-exhausted',error.message);}
}
