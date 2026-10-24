// Static shared topology. Coordinates are exact multiples of1/16m; phase and
// camera-relative translation belong to immutable frame data, not this mesh.
const LEVELS=Object.freeze([
  Object.freeze({length:16,resolution:256,hole:0,stitch: .5}),
  Object.freeze({length:128,resolution:256,hole:16,stitch:4}),
  Object.freeze({length:512,resolution:128,hole:128,stitch:0}),
]);

export function createSpectralCascadeMesh(){
  const vertices=[],indices=[],lookup=new Map(),ranges=[];
  function vertex(x,z){
    const key=`${x},${z}`;let index=lookup.get(key);
    if(index===undefined){index=vertices.length/2;lookup.set(key,index);vertices.push(x/16,z/16);}
    return index;
  }
  function triangle(a,b,c){
    const ax=vertices[2*a],az=vertices[2*a+1],bx=vertices[2*b],bz=vertices[2*b+1],cx=vertices[2*c],cz=vertices[2*c+1];
    const area=(bz-az)*(cx-ax)-(bx-ax)*(cz-az);
    if(area<0)throw Error('cascade mesh inverted stitch');
    if(area>0)indices.push(a,b,c);
  }
  for(const level of LEVELS){
    const start=indices.length,n=level.resolution,step=level.length*16/n,half=level.length*8,hole=level.hole*8;
    const spans=new Uint32Array(n*n*2);
    const grid=(x,z)=>{
      let px=x*step-half,pz=z*step-half;
      if(level.stitch&&(x===0||z===0||x===n||z===n)){
        const stitch=level.stitch*16;
        px=Math.round(px/stitch)*stitch;pz=Math.round(pz/stitch)*stitch;
      }
      return vertex(px,pz);
    };
    for(let z=0;z<n;z++)for(let x=0;x<n;x++){
      const px=x*step-half,pz=z*step-half;
      if(hole&&px>=-hole&&pz>=-hole&&px+step<=hole&&pz+step<=hole)continue;
      const span=(z*n+x)*2;spans[span]=indices.length;
      const a=grid(x,z),b=grid(x+1,z),c=grid(x,z+1),d=grid(x+1,z+1);
      triangle(a,c,b);triangle(b,c,d);
      spans[span+1]=indices.length-spans[span];
    }
    // Keep vertex IDs and oriented faces unchanged; compact neighboring cells
    // make consecutive 32-triangle BVH leaves spatial rather than long strips.
    const ordered=new Uint32Array(indices.length-start);let next=0;
    for(let code=0;code<n*n;code++){
      let x=0,z=0;
      for(let bit=0;2**bit<n;bit++){x|=((code>>>(bit*2))&1)<<bit;z|=((code>>>(bit*2+1))&1)<<bit;}
      const span=(z*n+x)*2,first=spans[span],count=spans[span+1];
      for(let j=0;j<count;j++)ordered[next++]=indices[first+j];
    }
    if(next!==ordered.length)throw Error('cascade spatial ordering lost faces');
    for(let i=0;i<ordered.length;i++)indices[start+i]=ordered[i];
    ranges.push(Object.freeze({length:level.length,resolution:n,firstIndex:start,indexCount:indices.length-start}));
  }
  return Object.freeze({positions:Float32Array.from(vertices),indices:Uint32Array.from(indices),
    vertexCount:vertices.length/2,ranges:Object.freeze(ranges)});
}
