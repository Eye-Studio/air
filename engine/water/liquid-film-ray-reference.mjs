import {measureSparseFilmGraph} from './liquid-film-field-metrics.mjs';
import {decodePublishedGlassPose} from '../game/glass-gpu-feedback.mjs';

const finite3=p=>Array.isArray(p)||ArrayBuffer.isView(p)
  ?p.length===3&&[...p].every(Number.isFinite):false;
const normal=(x,y,z)=>{const length=Math.hypot(x,y,z);return [x/length,y/length,z/length];};
const roots=(a,b,c)=>{
  if(a===0)return b===0?[]:[-c/b];
  const discriminant=b*b-4*a*c;
  if(discriminant<0)return [];
  const s=Math.sqrt(discriminant),q=-.5*(b+(b>=0?s:-s));
  return q===0?[-b/(2*a)]:[q/a,c/q].sort((x,y)=>x-y);
};

/** Exhaustive f64 diagnostic oracle. Production uses bounded GPU tile/cell walks.
 * The graph uses bilinear H and its own derivatives, not stored analytic slopes.
 */
export function createFilmRayReference(input) {
  const words=input.slice();measureSparseFilmGraph(words);
  const floats=new Float32Array(words.buffer,words.byteOffset,words.length);
  decodePublishedGlassPose(floats.slice(16,28));
  const cells=words[6],axis=cells+1,pitch=floats[4],floorY=floats[8],base=32+words[10]*4;
  if(!Number.isFinite(floorY)||Math.abs(floorY)>4096)throw RangeError('film floorY');
  const coords=new Int32Array(words.buffer),patches=[];
  for(let tile=0;tile<words[1];tile++)for(let row=0;row<cells;row++)for(let col=0;col<cells;col++){
    const gx=coords[32+tile*4]*cells+col,gz=coords[34+tile*4]*cells+row;
    const x0=Math.fround(pitch*gx),x1=Math.fround(pitch*(gx+1));
    const z0=Math.fround(pitch*gz),z1=Math.fround(pitch*(gz+1));
    const i=base+(words[35+tile*4]+row*axis+col)*4;
    const h00=floats[i],h10=floats[i+4],h01=floats[i+axis*4],h11=floats[i+axis*4+4];
    patches.push({gx,gz,x0,x1,z0,z1,a:h00,b:h10-h00,c:h01-h00,d:h11-h10-h01+h00,
      maxH:Math.max(h00,h10,h01,h11)});
  }
  const cellLookup=new Map(patches.map(p=>[`${p.gx},${p.gz}`,p]));
  const samplePatch=(patch,x,z)=>{
    const u=(x-patch.x0)/(patch.x1-patch.x0),v=(z-patch.z0)/(patch.z1-patch.z0);
    return {height:patch.a+patch.b*u+patch.c*v+patch.d*u*v,
      dx:(patch.b+patch.d*v)/(patch.x1-patch.x0),dz:(patch.c+patch.d*u)/(patch.z1-patch.z0)};
  };
  const sample=point=>{
    if(!finite3(point))throw RangeError('finite film sample point');
    const patch=patches.find(p=>point[0]>=p.x0&&point[0]<p.x1&&point[2]>=p.z0&&point[2]<p.z1)
      ??patches.find(p=>point[0]>=p.x0&&point[0]<=p.x1&&point[2]>=p.z0&&point[2]<=p.z1);
    return patch?samplePatch(patch,point[0],point[2]):{height:0,dx:0,dz:0};
  };
  return Object.freeze({
    sample,
    contains(point){
      const h=sample(point).height;
      if(h<=0||point[1]<floorY||point[1]>floorY+h)return 0;
      for(const p of patches){
        if(point[0]<p.x0||point[0]>p.x1||point[2]<p.z0||point[2]>p.z1)continue;
        for(const [on,nx,nz]of [[point[0]===p.x0,-1,0],[point[0]===p.x1,1,0],
          [point[2]===p.z0,0,-1],[point[2]===p.z1,0,1]]){
          if(on&&!cellLookup.has(`${p.gx+nx},${p.gz+nz}`))return 2;
        }
      }
      return point[1]===floorY||point[1]===floorY+h?2:1;
    },
    intersect(ro,rd,{tMin=0,tMax=100,knownOrigin=false}={}){
      if(!finite3(ro)||!finite3(rd)||Math.hypot(...rd)===0||!Number.isFinite(tMin)||!Number.isFinite(tMax)
        ||tMin<0||tMax<tMin||typeof knownOrigin!=='boolean')throw RangeError('film ray');
      let best=null;
      const consider=(t,patch,bottom,wallNormal)=>{
        if(!Number.isFinite(t)||t<tMin||t>tMax||(knownOrigin&&t===0)||best&&t>=best.t)return;
        const point=ro.map((value,i)=>value+rd[i]*t),eps=1e-12;
        if(point[0]<patch.x0-eps||point[0]>patch.x1+eps||point[2]<patch.z0-eps||point[2]>patch.z1+eps)return;
        const value=samplePatch(patch,point[0],point[2]);if(!(value.height>0))return;
        if(wallNormal&&(point[1]<floorY||point[1]>floorY+value.height))return;
        const n=wallNormal??(bottom?[0,-1,0]:normal(-value.dx,1,-value.dz));
        best={t,normal:n,valid:1,exhausted:0,entering:rd.reduce((sum,v,i)=>sum+v*n[i],0)<0?1:0};
      };
      for(const patch of patches){
        if(patch.maxH===0)continue;
        if(rd[0]===0&&ro[0]===patch.x1&&cellLookup.has(`${patch.gx+1},${patch.gz}`))continue;
        if(rd[2]===0&&ro[2]===patch.z1&&cellLookup.has(`${patch.gx},${patch.gz+1}`))continue;
        let lo=tMin,hi=tMax;
        for(const [dimension,min,max]of [[0,patch.x0,patch.x1],[2,patch.z0,patch.z1]]){
          if(rd[dimension]===0){if(ro[dimension]<min||ro[dimension]>max){hi=-1;break;}}
          else{const a=(min-ro[dimension])/rd[dimension],b=(max-ro[dimension])/rd[dimension];lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b));}
        }
        if(hi<=lo)continue;
        const sx=patch.x1-patch.x0,sz=patch.z1-patch.z0;
        const u=(ro[0]+rd[0]*lo-patch.x0)/sx,v=(ro[2]+rd[2]*lo-patch.z0)/sz;
        const du=rd[0]/sx,dv=rd[2]/sz;
        const a=-patch.d*du*dv,b=rd[1]-patch.b*du-patch.c*dv-patch.d*(u*dv+v*du);
        const c=ro[1]+rd[1]*lo-floorY-(patch.a+patch.b*u+patch.c*v+patch.d*u*v);
        for(const root of roots(a,b,c))if(root>=0&&root<=hi-lo&&2*a*root+b!==0)consider(lo+root,patch,false);
        if(rd[1]!==0){const bottom=(floorY-ro[1])/rd[1];if(bottom>=lo&&bottom<=hi)consider(bottom,patch,true);}
        for(const [axis,plane,nx,nz]of [[0,patch.x0,-1,0],[0,patch.x1,1,0],[2,patch.z0,0,-1],[2,patch.z1,0,1]]){
          if(rd[axis]===0||cellLookup.has(`${patch.gx+nx},${patch.gz+nz}`))continue;
          const t=(plane-ro[axis])/rd[axis];
          if(t>=lo&&t<=hi)consider(t,patch,false,[nx,0,nz]);
        }
      }
      return best??{t:-1,normal:[0,0,0],valid:1,exhausted:0,entering:0};
    },
    scope:'Exhaustive CPU bilinear film oracle, not scene/native/optical acceptance',
  });
}
