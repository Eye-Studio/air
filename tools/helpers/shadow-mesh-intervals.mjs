import * as f from '../../engine/world/f64-reference-interval.mjs';

const scalar = x => f.interval(x,x);
const shared = a => typeof SharedArrayBuffer !== 'undefined' && a.buffer instanceof SharedArrayBuffer;
const edge = (a,b,p) => f.sub(f.mul(f.sub(b[0],a[0]),f.sub(p[1],a[1])),
  f.mul(f.sub(b[1],a[1]),f.sub(p[0],a[0])));
const unknown = () => ({known:false,visibility:null});

/** CPU exact-real affine projection model over the supplied F32 coefficients
 * and vertices. Increasing projected Z means farther along the caster ray.
 * No clipping discards: every triangle contributes, including outside Z[0,1].
 * This is not a rounded-GPU, world/source completeness or canonical-v4 contract.
 */
export function buildShadowMeshIntervals({mesh,matrix,resolution=64}={}) {
  const positions=mesh?.positions,indices=mesh?.indices;
  if(!(positions instanceof Float32Array)||!(indices instanceof Uint32Array||indices instanceof Uint16Array)
    ||!(matrix instanceof Float32Array)||shared(positions)||shared(indices)||shared(matrix))
    throw TypeError('Unshared F32 positions/matrix and U16/U32 indices required');
  if(!Number.isInteger(resolution)||resolution<1||resolution>128||matrix.length!==16
    ||positions.length<9||positions.length%3||positions.length>393216*3
    ||!indices.length||indices.length%3||indices.length>8192*3)throw RangeError('Shadow interval shape/budget');
  for(const v of positions)if(!Number.isFinite(v))throw RangeError('Finite mesh positions required');
  for(const v of matrix)if(!Number.isFinite(v))throw RangeError('Finite affine matrix required');
  for(const i of indices)if(i>=positions.length/3)throw RangeError('Shadow triangle index');
  if(matrix[3]!==0||matrix[7]!==0||matrix[11]!==0||matrix[15]!==1)
    throw RangeError('Affine orthographic matrix required');
  const m=matrix.slice(), rows=[0,1,2].map(k=>[m[k],m[4+k],m[8+k]].map(scalar));
  const determinant=f.dot3(rows[0],[
    f.sub(f.mul(rows[1][1],rows[2][2]),f.mul(rows[1][2],rows[2][1])),
    f.sub(f.mul(rows[1][2],rows[2][0]),f.mul(rows[1][0],rows[2][2])),
    f.sub(f.mul(rows[1][0],rows[2][1]),f.mul(rows[1][1],rows[2][0]))]);
  if(determinant.min<=0&&determinant.max>=0)throw RangeError('Nondegenerate affine depth convention required');
  const project = p => rows.map((row,k)=>f.add(f.dot3(row,p.map(scalar)),scalar(m[12+k])));
  const screen = p => [f.mul(f.add(p[0],scalar(1)),scalar(resolution/2)),
    f.mul(f.sub(scalar(1),p[1]),scalar(resolution/2))];
  const plans=[];
  let candidateCellWork=0;
  // First establish the TOTAL cell-work budget; no per-cell raster loops yet.
  for(let t=0;t<indices.length;t+=3) {
    const vertices=[0,1,2].map(k=>{
      const i=indices[t+k]*3;return project([positions[i],positions[i+1],positions[i+2]]);
    });
    const xy=vertices.map(screen);
    const lo=[0,1].map(k=>Math.min(...xy.map(p=>p[k].min)));
    const hi=[0,1].map(k=>Math.max(...xy.map(p=>p[k].max)));
    if(hi[0]<0||hi[1]<0||lo[0]>resolution||lo[1]>resolution)continue;
    const first=lo.map(v=>Math.max(0,Math.min(resolution-1,Math.floor(v))));
    const last=hi.map(v=>Math.max(0,Math.min(resolution-1,Math.floor(v))));
    candidateCellWork+=(last[0]-first[0]+1)*(last[1]-first[1]+1);
    if(candidateCellWork>2000000)throw RangeError('Shadow candidate-cell work budget exceeded');
    const area=edge(xy[0],xy[1],xy[2]);
    const sign=area.min>0?1:area.max<0?-1:0;
    let plane=null;
    if(sign) {
      const dx1=f.sub(xy[1][0],xy[0][0]),dy1=f.sub(xy[1][1],xy[0][1]);
      const dx2=f.sub(xy[2][0],xy[0][0]),dy2=f.sub(xy[2][1],xy[0][1]);
      const dz1=f.sub(vertices[1][2],vertices[0][2]),dz2=f.sub(vertices[2][2],vertices[0][2]);
      plane={z:vertices[0][2],sx:f.div(f.sub(f.mul(dz1,dy2),f.mul(dz2,dy1)),area),
        sy:f.div(f.sub(f.mul(dx1,dz2),f.mul(dx2,dz1)),area)};
    }
    plans.push({xy,first,last,sign,plane,
      low:Math.min(...vertices.map(v=>v[2].min)),high:Math.max(...vertices.map(v=>v[2].max))});
  }
  const lower=new Float64Array(resolution*resolution).fill(Infinity);
  const upper=new Float64Array(resolution*resolution).fill(Infinity);
  const empty=new Uint8Array(resolution*resolution).fill(1);
  for(const p of plans)for(let y=p.first[1];y<=p.last[1];y++)for(let x=p.first[0];x<=p.last[0];x++) {
    const corners=[[x,y],[x+1,y],[x,y+1],[x+1,y+1]].map(v=>v.map(scalar));
    let cellLow=p.low,cellHigh=p.high;
    if(p.plane) {
      // A cell rectangle contains its clipped triangle portion. The affine
      // plane reaches extrema at corners; intersect with whole-triangle depth.
      const depths=corners.map(q=>f.add(p.plane.z,f.add(
        f.mul(p.plane.sx,f.sub(q[0],p.xy[0][0])),f.mul(p.plane.sy,f.sub(q[1],p.xy[0][1])))));
      cellLow=Math.max(cellLow,Math.min(...depths.map(v=>v.min)));
      cellHigh=Math.min(cellHigh,Math.max(...depths.map(v=>v.max)));
    }
    const i=y*resolution+x;lower[i]=Math.min(lower[i],cellLow);empty[i]=0;
    if(!p.sign)continue; // Degenerate/uncertain projections still constrain lower.
    let inside=true;
    for(const q of corners) {
      for(let k=0;k<3;k++) {
        const e=edge(p.xy[k],p.xy[(k+1)%3],q);
        if(!(p.sign>0?e.min>0:e.max<0)){inside=false;break;}
      }
      if(!inside)break;
    }
    if(inside)upper[i]=Math.min(upper[i],cellHigh);
  }
  const metadata=Object.freeze({resolution,triangleCount:indices.length/3,candidateCellWork,
    emptyCells:empty.reduce((a,b)=>a+b,0),fullCoverCells:upper.reduce((n,v)=>n+Number(Number.isFinite(v)),0),
    matrix:Object.freeze(Array.from(m)),depthConvention:'increasing affine Z is farther along a fixed-XY caster ray',
    sourceCoverageCertified:false,gpuCertified:false,
    scope:'Supplied triangle mesh only; exact-real F32-coefficient affine model. No GPU serialization of Infinity: empty flags and finite-bound validity must be encoded explicitly by any future adapter.'});
  return Object.freeze({metadata,
    query(position) {
      if(!(Array.isArray(position)||position instanceof Float32Array||position instanceof Float64Array)
        ||position.length!==3||(ArrayBuffer.isView(position)&&shared(position))
        ||!Array.from(position).every(Number.isFinite))throw TypeError('Finite unshared query vec3 required');
      let p,xy;
      try{p=project(Array.from(position));xy=screen(p);}catch{return unknown();}
      if(p[2].min<0||p[2].max>1||xy.some(v=>v.min<0||v.max>=resolution))return unknown();
      const cells=xy.map(v=>[Math.floor(v.min),Math.floor(v.max)]);
      if(cells.some(([a,b])=>a!==b))return unknown();
      const i=cells[1][0]*resolution+cells[0][0];
      if(empty[i])return {known:true,visibility:1};
      if(p[2].max<lower[i])return {known:true,visibility:1};
      if(Number.isFinite(upper[i])&&p[2].min>upper[i])return {known:true,visibility:0};
      return unknown();
    },
    snapshot(){return {lower:lower.slice(),upper:upper.slice(),empty:empty.slice()};}
  });
}
