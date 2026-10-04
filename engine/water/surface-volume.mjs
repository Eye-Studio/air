/** Bounded volume enclosure of scalar>iso intersect fixed positive half-spaces. */
import { validateLiquidGlassDomain, classifyGlassVolumeBox, bisectGlassVolumeBox, glassVolumeSplitWeights } from './glass-volume-domain.mjs';
const bits = new DataView(new ArrayBuffer(8));
function directed(value, up) {
  if (value === 0) return up ? Number.MIN_VALUE : -Number.MIN_VALUE;
  bits.setFloat64(0,value);
  bits.setBigUint64(0,bits.getBigUint64(0)+((value>0)===up ? 1n : -1n));
  return bits.getFloat64(0);
}
const upperAdd = (a,b) => directed(a+b,true);
const lowerAdd = (a,b) => Math.max(0,directed(a+b,false));

export function validateLiquidVolumeClipPlanes(planes = []) {
  if (!Array.isArray(planes) || planes.length > 16) throw new RangeError('at most sixteen fixed clip planes');
  return Object.freeze(Array.from(planes, plane => {
    if ((!Array.isArray(plane) && !(plane instanceof Float32Array)) || plane.length !== 4) {
      throw new TypeError('clip plane requires a dense canonical f32 vec4');
    }
    const p = [plane[0], plane[1], plane[2], plane[3]];
    if (!p.every(v => Number.isFinite(v) && Math.fround(v) === v)
      || Math.max(...p.slice(0, 3).map(Math.abs)) > 1
      || !p.slice(0, 3).some(v => v !== 0) || Math.abs(p[3]) > 4096) {
      throw new RangeError('invalid fixed local clip plane');
    }
    return Object.freeze(p);
  }));
}

function roundedAdd(a, b, up) {
  const sum = a + b, virtualB = sum - a;
  const error = (a - (sum - virtualB)) + (b - virtualB);
  return (up && error > 0) || (!up && error < 0) ? directed(sum, up) : sum;
}

function planeCorner(plane, point, up) {
  // Products of two canonical f32 values are exact in f64. Only additions
  // need directed error recovery; preserve exact zero on a contact plane.
  let value = plane[3];
  for (let k = 0; k < 3; k++) value = roundedAdd(value, plane[k] * point[k], up);
  return value;
}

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

function averageDirected(a,b,up) {
  const sum=a+b,bVirtual=sum-a,error=(a-(sum-bVirtual))+(b-bVirtual),half=sum*.5;
  return (up&&error>0)||(!up&&error<0) ? directed(half,up) : half;
}

function bisectCorners(corners,axis,up) {
  const bit=1<<axis;
  return [0,1].map(child => Array.from({length:8},(_,corner) => {
    if (((corner&bit)!==0)===Boolean(child)) return corners[corner];
    return averageDirected(corners[corner&~bit],corners[corner|bit],up);
  }));
}

function subdivideCorners(corners,up) {
  const grid=new Float64Array(27);
  const index=(x,y,z) => (z*3+y)*3+x;
  for (let z=0;z<2;z++) for (let y=0;y<2;y++) for (let x=0;x<2;x++)
    grid[index(x*2,y*2,z*2)]=corners[(z*2+y)*2+x];
  const average=(a,b) => averageDirected(a,b,up);
  for (const z of [0,2]) for (const y of [0,2]) grid[index(1,y,z)]=average(grid[index(0,y,z)],grid[index(2,y,z)]);
  for (const z of [0,2]) for (let x=0;x<3;x++) grid[index(x,1,z)]=average(grid[index(x,0,z)],grid[index(x,2,z)]);
  for (let y=0;y<3;y++) for (let x=0;x<3;x++) grid[index(x,y,1)]=average(grid[index(x,y,0)],grid[index(x,y,2)]);
  return Array.from({length:8},(_,child) => {
    const x=child&1,y=(child>>1)&1,z=(child>>2)&1;
    return Array.from({length:8},(_,corner) => grid[index(x+(corner&1),y+((corner>>1)&1),z+((corner>>2)&1))]);
  });
}

function directedCellVolumes(spaceLo, spaceHi) {
  const dx=spaceHi[0]-spaceLo[0],dy=spaceHi[1]-spaceLo[1],dz=spaceHi[2]-spaceLo[2];
  return {
    loVolume:directed(directed(directed(dx,false)*directed(dy,false),false)*directed(dz,false),false),
    hiVolume:directed(directed(directed(dx,true)*directed(dy,true),true)*directed(dz,true),true),
  };
}

/** Shared directed adaptive enclosure over canonical f32 cells. Budgets are global.
 * Producer is synchronous; retained scalar/bounds data is snapshotted per cell.
 */
export function encloseDirectedLiquidVolumeCells(addCells,{iso,nodeCount,absoluteToleranceM3=1e-9,maxRefinements=100000,maxFrontier=250000,maxDepth=16,clipPlanes=[],glass=null}={}) {
  if (typeof addCells!=='function') throw new TypeError('synchronous cell producer required');
  if (!Number.isFinite(iso) || Math.fround(iso)!==iso) throw new RangeError('visible volume iso');
  if (!Number.isInteger(nodeCount) || nodeCount<0 || nodeCount>1048576) throw new RangeError('visible volume field capacity');
  if (!Number.isFinite(absoluteToleranceM3) || absoluteToleranceM3<=0) throw new RangeError('positive volume tolerance');
  for (const [value,max] of [[maxRefinements,1000000],[maxFrontier,1000000],[maxDepth,32]])
    if (!Number.isInteger(value) || value<1 || value>max) throw new RangeError('visible volume work bounds');
  const planes = validateLiquidVolumeClipPlanes(clipPlanes);
  const material = validateLiquidGlassDomain(glass);
  // Bound retained corner sets too, not only boxes: adding many planes must
  // not multiply the configured heap into an unbounded memory allocation.
  const frontierLimit = Math.min(maxFrontier, Math.floor(2000000 / (1 + planes.length + (material ? 1 : 0))));
  const heap=[];let lower=0,insideUpper=0,uncertainUpper=0,initialAmbiguousCells=0,refinements=0,limitedReason=null;
  const classify=(box, initial=false)=>{
    if (Math.max(...box.hi)<=iso) return;
    if (box.clipHi.some(corners => Math.max(...corners) <= 0)) return;
    const glassClass = material ? classifyGlassVolumeBox(material,box.spaceLo,box.spaceHi) : 1;
    if (glassClass===2) return;
    if (glassClass===1 && Math.min(...box.lo)>=iso && box.clipLo.every(corners => Math.min(...corners) >= 0)) {
      lower=lowerAdd(lower,box.loVolume);insideUpper=upperAdd(insideUpper,box.hiVolume);return;
    }
    if (initial) initialAmbiguousCells++;
    uncertainUpper=upperAdd(uncertainUpper,box.hiVolume);
    if (heap.length<frontierLimit) push(heap,box);else limitedReason='frontier';
  };
  let cellCount=0;
  const production=addCells((inputValues,corners,inputLo,inputHi)=>{
    if (++cellCount>nodeCount) throw new RangeError('visible volume initial cell capacity');
    const canonical=v=>Number.isFinite(v)&&Math.fround(v)===v;
    const dense=(a,n)=>Array.isArray(a)&&a.length===n&&Array.from(a).every(canonical);
    if (!dense(inputValues,8)||!dense(inputLo,3)||!dense(inputHi,3)
      || inputLo.some((v,k)=>!(inputHi[k]>v))
      || !Array.isArray(corners)||corners.length!==8) throw new TypeError('invalid canonical volume cell');
    for (let i=0;i<8;i++) {
      if (!dense(corners[i],3)||corners[i].some((v,k)=>v!==((i&(1<<k))?inputHi[k]:inputLo[k]))) {
        throw new TypeError('volume corners disagree with bounds');
      }
    }
    const values=inputValues.slice(),spaceLo=inputLo.slice(),spaceHi=inputHi.slice();
    if (Math.max(...values)<=iso) return;
    const {loVolume,hiVolume}=directedCellVolumes(spaceLo,spaceHi);
    const clipLo = planes.map(p => corners.map(c => planeCorner(p,c,false)));
    const clipHi = planes.map(p => corners.map(c => planeCorner(p,c,true)));
    classify({lo:values,hi:values,clipLo,clipHi,loVolume,hiVolume,depth:0,...(material ? {spaceLo,spaceHi,axisDepth:[0,0,0]} : {})},true);
  });
  if (production!==undefined) throw new TypeError('cell producer must return synchronously without a value');
  while (!limitedReason && heap.length && upperAdd(insideUpper,uncertainUpper)-lower>absoluteToleranceM3) {
    if (refinements>=maxRefinements) {limitedReason='refinements';break;}
    if (heap.length+(material ? 1 : 7)>frontierLimit) {limitedReason='frontier';break;}
    const box=pop(heap);
    let splitAxis=-1;
    if (material) {
      // When only the curved material is uncertain, avoid repeatedly splitting
      // along its already-resolved extrusion direction. Other fields stay spatial.
      const glassOnly=Math.min(...box.lo)>=iso && box.clipLo.every(c => Math.min(...c)>=0);
      const weights=glassOnly ? glassVolumeSplitWeights(material,box.spaceLo,box.spaceHi)
        : box.spaceLo.map((lo,k) => box.spaceHi[k]-lo);
      for (let k=0;k<3;k++) if (box.axisDepth[k]<maxDepth && (!glassOnly || weights[k]>0) && (splitAxis<0
        || weights[k]>weights[splitAxis])) splitAxis=k;
    }
    if (material ? splitAxis<0 : box.depth>=maxDepth) {push(heap,box);limitedReason='depth';break;}
    uncertainUpper=Math.max(0,directed(uncertainUpper-box.hiVolume,true));
    const subdivide=(c,up) => material ? bisectCorners(c,splitAxis,up) : subdivideCorners(c,up);
    const low=subdivide(box.lo,false),high=subdivide(box.hi,true);
    const clipLo = box.clipLo.map(c => subdivide(c,false));
    const clipHi = box.clipHi.map(c => subdivide(c,true));
    const children=material ? 2 : 8;
    for (let i=0;i<children;i++) {
      const axisDepth=material ? box.axisDepth.slice() : null;
      if (material) axisDepth[splitAxis]++;
      classify({lo:low[i],hi:high[i],clipLo:clipLo.map(c => c[i]),clipHi:clipHi.map(c => c[i]),
        loVolume:box.loVolume/children,hiVolume:box.hiVolume/children,depth:box.depth+1,
        ...(material ? {...bisectGlassVolumeBox(box.spaceLo,box.spaceHi,splitAxis,i),axisDepth} : {})});
    }
    refinements++;
  }
  const upper=upperAdd(insideUpper,uncertainUpper),width=upper-lower;
  if (width>absoluteToleranceM3 && !limitedReason && !heap.length) limitedReason='roundoff';
  return {lowerVolumeM3:lower,upperVolumeM3:upper,uncertaintyM3:width,
    converged:width<=absoluteToleranceM3,limitedReason,initialAmbiguousCells,refinements,frontier:heap.length,nodeCount,
    clipPlaneCount:planes.length,glassExcluded:material!==null,subdivision:material ? 'binary-material-aware' : 'octree',frontierLimit};
}

export function encloseLiquidVisibleVolume(field,{absoluteToleranceM3=1e-9,maxRefinements=100000,maxFrontier=250000,maxDepth=16,clipPlanes=[],glass=null}={}) {
  if (!(field instanceof Float32Array) || field.length<32 || (field[0]!==1 && field[0]!==2) || field[1]!==1 || !field.every(Number.isFinite))
    throw new TypeError('visible volume requires an enabled finite field');
  if (!Number.isFinite(absoluteToleranceM3) || absoluteToleranceM3<=0) throw new RangeError('positive volume tolerance');
  for (const [value,max] of [[maxRefinements,1000000],[maxFrontier,1000000],[maxDepth,32]])
    if (!Number.isInteger(value) || value<1 || value>max) throw new RangeError('visible volume work bounds');
  validateLiquidVolumeClipPlanes(clipPlanes);
  validateLiquidGlassDomain(glass);
  const dims=[...field.slice(2,5)],nodeCount=dims.reduce((a,b)=>a*b,1);
  if (dims.some(n=>!Number.isInteger(n)||n<2||n>1024) || nodeCount>1048576 || field.length<32+nodeCount*4)
    throw new RangeError('visible volume field capacity');
  const axes=dims.map((n,k)=>{
    if (!(field[12+k]>0)) throw new RangeError('visible volume spacing');
    const coords=Array.from({length:n},(_,i)=>Math.fround(field[8+k]+Math.fround(field[12+k]*i)));
    if (!coords.every(Number.isFinite) || coords.some((v,i)=>i&&!(v>coords[i-1]))) throw new RangeError('visible volume collapsed lattice');
    return coords;
  });
  const [nx,ny,nz]=dims;
  return encloseDirectedLiquidVolumeCells(add => {
    for (let z=0;z<nz-1;z++) for (let y=0;y<ny-1;y++) for (let x=0;x<nx-1;x++) {
      const values=Array.from({length:8},(_,i)=>field[32+(((z+((i>>2)&1))*ny+y+((i>>1)&1))*nx+x+(i&1))*4]);
      const spaceLo = [axes[0][x],axes[1][y],axes[2][z]],spaceHi = [axes[0][x+1],axes[1][y+1],axes[2][z+1]];
      const corners = Array.from({length:8},(_,i) => [axes[0][x+(i&1)],axes[1][y+((i>>1)&1)],axes[2][z+((i>>2)&1)]]);
      add(values,corners,spaceLo,spaceHi);
    }
  }, {iso:field[5],nodeCount,absoluteToleranceM3,maxRefinements,maxFrontier,maxDepth,clipPlanes,glass});
}
