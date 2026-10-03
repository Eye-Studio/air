/** Bounded volume enclosure of {trilinear density > iso}, not a particle mass integral. */
const bits = new DataView(new ArrayBuffer(8));
function directed(value, up) {
  if (value === 0) return up ? Number.MIN_VALUE : -Number.MIN_VALUE;
  bits.setFloat64(0,value);
  bits.setBigUint64(0,bits.getBigUint64(0)+((value>0)===up ? 1n : -1n));
  return bits.getFloat64(0);
}
const upperAdd = (a,b) => directed(a+b,true);
const lowerAdd = (a,b) => Math.max(0,directed(a+b,false));

function push(heap,box) {
  heap.push(box);let i=heap.length-1;
  while (i>0) {
    const parent=(i-1)>>1;
    if (heap[parent].hiVolume>=box.hiVolume) break;
    heap[i]=heap[parent];i=parent;
  }
  heap[i]=box;
}
function pop(heap) {
  const top=heap[0],last=heap.pop();
  if (heap.length) {
    let i=0;
    while (i*2+1<heap.length) {
      let child=i*2+1;
      if (child+1<heap.length && heap[child+1].hiVolume>heap[child].hiVolume) child++;
      if (last.hiVolume>=heap[child].hiVolume) break;
      heap[i]=heap[child];i=child;
    }
    heap[i]=last;
  }
  return top;
}

function subdivideCorners(corners,up) {
  const grid=new Float64Array(27);
  const index=(x,y,z) => (z*3+y)*3+x;
  for (let z=0;z<2;z++) for (let y=0;y<2;y++) for (let x=0;x<2;x++)
    grid[index(x*2,y*2,z*2)]=corners[(z*2+y)*2+x];
  const average=(a,b) => {
    const sum=a+b,bVirtual=sum-a;
    const error=(a-(sum-bVirtual))+(b-bVirtual);
    const half=sum*.5;
    // TwoSum detects the rounding direction; exact dyadic samples stay exact.
    return (up&&error>0)||(!up&&error<0) ? directed(half,up) : half;
  };
  for (const z of [0,2]) for (const y of [0,2]) grid[index(1,y,z)]=average(grid[index(0,y,z)],grid[index(2,y,z)]);
  for (const z of [0,2]) for (let x=0;x<3;x++) grid[index(x,1,z)]=average(grid[index(x,0,z)],grid[index(x,2,z)]);
  for (let y=0;y<3;y++) for (let x=0;x<3;x++) grid[index(x,y,1)]=average(grid[index(x,y,0)],grid[index(x,y,2)]);
  return Array.from({length:8},(_,child) => {
    const x=child&1,y=(child>>1)&1,z=(child>>2)&1;
    return Array.from({length:8},(_,corner) => grid[index(x+(corner&1),y+((corner>>1)&1),z+((corner>>2)&1))]);
  });
}

export function encloseLiquidVisibleVolume(field,{absoluteToleranceM3=1e-9,maxRefinements=100000,maxFrontier=250000,maxDepth=16}={}) {
  if (!(field instanceof Float32Array) || field.length<32 || field[0]!==1 || field[1]!==1 || !field.every(Number.isFinite)
    || !(field[5]>0)) throw new TypeError('visible volume requires an enabled finite field');
  if (!Number.isFinite(absoluteToleranceM3) || absoluteToleranceM3<=0) throw new RangeError('positive volume tolerance');
  for (const [value,max] of [[maxRefinements,1000000],[maxFrontier,1000000],[maxDepth,32]])
    if (!Number.isInteger(value) || value<1 || value>max) throw new RangeError('visible volume work bounds');
  const dims=[...field.slice(2,5)],nodeCount=dims.reduce((a,b)=>a*b,1);
  if (dims.some(n=>!Number.isInteger(n)||n<2||n>1024) || nodeCount>1048576 || field.length<32+nodeCount*4)
    throw new RangeError('visible volume field capacity');
  const axes=dims.map((n,k)=>{
    if (!(field[12+k]>0)) throw new RangeError('visible volume spacing');
    const coords=Array.from({length:n},(_,i)=>Math.fround(field[8+k]+Math.fround(field[12+k]*i)));
    if (!coords.every(Number.isFinite) || coords.some((v,i)=>i&&!(v>coords[i-1]))) throw new RangeError('visible volume collapsed lattice');
    return coords;
  });
  const iso=field[5],heap=[];let lower=0,insideUpper=0,uncertainUpper=0,initialAmbiguousCells=0,refinements=0,limitedReason=null;
  const classify=box=>{
    if (Math.max(...box.hi)<=iso) return;
    if (Math.min(...box.lo)>=iso) {lower=lowerAdd(lower,box.loVolume);insideUpper=upperAdd(insideUpper,box.hiVolume);return;}
    uncertainUpper=upperAdd(uncertainUpper,box.hiVolume);
    if (heap.length<maxFrontier) push(heap,box);else limitedReason='frontier';
  };
  const [nx,ny,nz]=dims;
  for (let z=0;z<nz-1;z++) for (let y=0;y<ny-1;y++) for (let x=0;x<nx-1;x++) {
    const values=Array.from({length:8},(_,i)=>field[32+(((z+((i>>2)&1))*ny+y+((i>>1)&1))*nx+x+(i&1))*4]);
    if (Math.max(...values)<=iso) continue;
    const dx=axes[0][x+1]-axes[0][x],dy=axes[1][y+1]-axes[1][y],dz=axes[2][z+1]-axes[2][z];
    const loVolume=directed(directed(directed(dx,false)*directed(dy,false),false)*directed(dz,false),false);
    const hiVolume=directed(directed(directed(dx,true)*directed(dy,true),true)*directed(dz,true),true);
    if (Math.min(...values)<iso) initialAmbiguousCells++;
    classify({lo:values,hi:values,loVolume,hiVolume,depth:0});
  }
  while (!limitedReason && heap.length && upperAdd(insideUpper,uncertainUpper)-lower>absoluteToleranceM3) {
    if (refinements>=maxRefinements) {limitedReason='refinements';break;}
    if (heap.length+7>maxFrontier) {limitedReason='frontier';break;}
    const box=pop(heap);
    if (box.depth>=maxDepth) {push(heap,box);limitedReason='depth';break;}
    uncertainUpper=Math.max(0,directed(uncertainUpper-box.hiVolume,true));
    const low=subdivideCorners(box.lo,false),high=subdivideCorners(box.hi,true);
    for (let i=0;i<8;i++) classify({lo:low[i],hi:high[i],loVolume:box.loVolume/8,hiVolume:box.hiVolume/8,depth:box.depth+1});
    refinements++;
  }
  const upper=upperAdd(insideUpper,uncertainUpper),width=upper-lower;
  if (width>absoluteToleranceM3 && !limitedReason && !heap.length) limitedReason='roundoff';
  return {lowerVolumeM3:lower,upperVolumeM3:upper,uncertaintyM3:width,
    converged:width<=absoluteToleranceM3,limitedReason,initialAmbiguousCells,refinements,frontier:heap.length,nodeCount};
}
