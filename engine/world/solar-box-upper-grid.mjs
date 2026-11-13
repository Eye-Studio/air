const vec=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=v=>{const n=Math.hypot(...v);if(!(n>1e-12))throw RangeError('Nonzero direction');return v.map(x=>x/n);};

/** CPU/F64 geometric prototype. Covers supplied boxes only, never certifies
 * terrain/source completeness or rounded GPU rays. No shadow darkness output. */
export function buildSolarBoxUpperGrid({boxes,sunDirection,origin=[0,0,0],width,height,cellSize,
  minX,minY,maxCells=1048576,maxVisits=4194304}={}){
  if(!Array.isArray(boxes)||boxes.length>100000||!vec(sunDirection)||!vec(origin)
    ||![width,height,maxCells,maxVisits].every(Number.isSafeInteger)||width<1||height<1||maxCells<1||maxVisits<1
    ||maxCells>1048576||maxVisits>4194304||width*height>maxCells
    ||![cellSize,minX,minY,minX+width*cellSize,minY+height*cellSize].every(Number.isFinite)||cellSize<=0
    ||cellSize<.001||origin.some(v=>Math.abs(v)>1e15)
    ||[minX,minY,minX+width*cellSize,minY+height*cellSize].some(v=>Math.abs(v)>1e6)
    ||!(minX+width*cellSize>minX)||!(minY+height*cellSize>minY))
    throw RangeError('Bounded finite solar grid required');
  const sun=unit(sunDirection),axis=Math.abs(sun[1])<.9?[0,1,0]:[1,0,0];
  const right=unit(cross(axis,sun)),up=unit(cross(sun,right)),base=origin.slice();
  const upper=new Float64Array(width*height).fill(-Infinity);let visits=0;
  const project=p=>{
    const d=p.map((x,i)=>x-base[i]),result=[dot(d,right),dot(d,up),dot(d,sun)];
    if(!result.every(Number.isFinite))throw RangeError('Solar projection overflow');return result;
  };
  for(const box of boxes){
    if(!vec(box?.min)||!vec(box?.max)||box.min.some((v,i)=>v>box.max[i]))throw RangeError('Finite ordered box required');
    if([...box.min,...box.max].some((v,i)=>Math.abs(v-base[i%3])>1e6))throw RangeError('Local solar box domain exceeded');
    const points=[];
    for(let k=0;k<8;k++)points.push(project([0,1,2].map(i=>(k&(1<<i))?box.max[i]:box.min[i])));
    const low=[0,1].map(i=>Math.min(...points.map(p=>p[i]))),high=[0,1].map(i=>Math.max(...points.map(p=>p[i])));
    // Host arithmetic slack and one-cell expansion intentionally over-cover.
    const guard=128*Number.EPSILON*Math.max(1,...points.flat().map(Math.abs),...base.map(Math.abs));
    const depth=Math.max(...points.map(p=>p[2]))+guard;
    const x0=Math.max(0,Math.floor((low[0]-guard-minX)/cellSize)-1),x1=Math.min(width-1,Math.floor((high[0]+guard-minX)/cellSize)+1);
    const y0=Math.max(0,Math.floor((low[1]-guard-minY)/cellSize)-1),y1=Math.min(height-1,Math.floor((high[1]+guard-minY)/cellSize)+1);
    const count=Math.max(0,x1-x0+1)*Math.max(0,y1-y0+1);
    if(visits+count>maxVisits)throw RangeError('Solar grid visit budget');visits+=count;
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)upper[y*width+x]=Math.max(upper[y*width+x],depth);
  }
  return Object.freeze({width,height,visits,bytes:upper.byteLength,sourceCoverageCertified:false,gpuCertified:false,
    query(position){
      if(!vec(position))throw RangeError('Finite receiver required');
      if(position.some((v,i)=>Math.abs(v-base[i])>1e6))return Object.freeze({status:'unknown'});
      const p=project(position),x=Math.floor((p[0]-minX)/cellSize),y=Math.floor((p[1]-minY)/cellSize);
      if(x<0||y<0||x>=width||y>=height)return Object.freeze({status:'unknown'});
      const guard=256*Number.EPSILON*Math.max(1,...position.map(Math.abs),...base.map(Math.abs));
      const bound=upper[y*width+x];
      return Object.freeze({status:p[2]-guard>bound?'clear-for-supplied-boxes':'unknown',upper:bound});
    },scope:'F64 supplied-AABB geometric prototype only. Unknown is not blocked; no whole-world, terrain, GPU or runtime acceptance.'});
}
