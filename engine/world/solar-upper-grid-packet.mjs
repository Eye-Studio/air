import {outwardFloat32Interval} from './height-envelope.mjs';
const vector=v=>Array.isArray(v)&&v.length===3&&Array.from(v).every(Number.isFinite);

/** OFF numeric GPU packet; source/world/ray coverage remains caller-owned. */
export function packSolarUpperGrid(snapshot){
  const {width,height,minX,minY,cellSize,axes,origin,upper}=snapshot??{};
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>4096||height>4096
    ||width*height>1048576||!(upper instanceof Float64Array)||upper.length!==width*height
    ||![minX,minY,cellSize].every(v=>Number.isFinite(v)&&Math.fround(v)===v)||cellSize<.001
    ||!Array.isArray(axes)||axes.length!==3||!Array.from(axes).every(vector)||!vector(origin))
    throw RangeError('Bounded exact-grid snapshot required');
  const frame=new Float32Array(40),words=new Uint32Array(frame.buffer),cells=new Uint32Array(width*height*2),depths=new Float32Array(cells.buffer);
  for(const [i,v]of [...axes,origin].entries())for(let k=0;k<3;k++){
    const interval=outwardFloat32Interval(v[k],v[k]);frame[i*8+k]=interval.min;frame[i*8+4+k]=interval.max;
  }
  frame.set([minX,minY,cellSize,1e6],32);words.set([width,height,width*height,1],36);
  for(let i=0;i<upper.length;i++){
    if(upper[i]===-Infinity)continue;
    if(!Number.isFinite(upper[i]))throw RangeError('Finite upper depth or empty cell required');
    depths[i*2]=outwardFloat32Interval(upper[i],upper[i]).max;cells[i*2+1]=1;
  }
  return Object.freeze({frame,cells,sourceCoverageCertified:false,gpuCertified:false});
}
