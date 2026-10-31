import test from 'node:test';
import assert from 'node:assert/strict';
import {createSourceAlignedPlanetMesh as create} from '../engine/terrain/source-aligned-planet-mesh.mjs';

function fixture(){
  const width=9,height=7,samples=new Float64Array(width*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)samples[y*width+x]=100+2*x-3*y;
  samples[width+1]+=35;samples[width+2]+=12;
  return {grid:{horizontalCrs:4326,verticalCrs:3855,grid:'PixelIsPoint',width,height,samples,
    origin:[179.997,23],step:[.001,-.001]},rectangle:{x0:0,y0:0,x1:8,y1:6},
    radius:6371000,generation:'synthetic-source-v1',positionErrorMeters:.25,maxLeaves:2048,maxDepth:20};
}
function point(o,x,y){
  const {grid:g}=o,i=Math.min(g.width-2,Math.floor(x)),j=Math.min(g.height-2,Math.floor(y));
  const u=x-i,v=y-j;
  const h=(1-v)*((1-u)*g.samples[j*g.width+i]+u*g.samples[j*g.width+i+1])
    +v*((1-u)*g.samples[(j+1)*g.width+i]+u*g.samples[(j+1)*g.width+i+1]);
  const lat=(g.origin[1]+g.step[1]*y)*Math.PI/180,lon=(g.origin[0]+g.step[0]*x)*Math.PI/180,r=o.radius+h;
  return [r*Math.cos(lat)*Math.sin(lon),r*Math.sin(lat),r*Math.cos(lat)*Math.cos(lon)];
}
function topology(mesh){
  const edges=new Map(),uv=mesh.sourceCoordinates,p=mesh.positions;
  let area=0;
  for(let at=0;at<mesh.indices.length;at+=3){
    const ids=Array.from(mesh.indices.subarray(at,at+3)),[a,b,c]=ids;
    const twice=(uv[b*2]-uv[a*2])*(uv[c*2+1]-uv[a*2+1])-(uv[b*2+1]-uv[a*2+1])*(uv[c*2]-uv[a*2]);
    assert.ok(twice<0,'consistent outward parameter winding');area-=twice/2;
    const u=[0,1,2].map(k=>p[b*3+k]-p[a*3+k]),v=[0,1,2].map(k=>p[c*3+k]-p[a*3+k]);
    const normal=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const radial=[mesh.anchor.x+p[a*3],mesh.anchor.y+p[a*3+1],mesh.anchor.z+p[a*3+2]];
    assert.ok(normal.reduce((sum,n,k)=>sum+n*radial[k],0)>0,'packed outward nonzero triangle');
    for(let i=0;i<3;i++){
      const a=ids[i],b=ids[(i+1)%3],key=Math.min(a,b)+':'+Math.max(a,b);
      if(!edges.has(key))edges.set(key,[]);edges.get(key).push([a,b]);
    }
  }
  const r=mesh.rectangle;
  assert.ok(Math.abs(area-(r.x1-r.x0)*(r.y1-r.y0))<1e-10,'complete nonoverlapping parameter area');
  for(const pairs of edges.values()){
    const [a,b]=pairs[0],ax=uv[a*2],ay=uv[a*2+1],bx=uv[b*2],by=uv[b*2+1];
    const boundary=(ax===bx&&(ax===r.x0||ax===r.x1))||(ay===by&&(ay===r.y0||ay===r.y1));
    assert.equal(pairs.length,boundary?1:2,'internal edge incidence exactly two');
    if(pairs.length===2)assert.deepEqual(pairs[1],[b,a],'opposite shared-edge direction');
    for(let id=0;id<uv.length/2;id++){
      if(id===a||id===b)continue;
      const x=uv[id*2],y=uv[id*2+1],cross=(x-ax)*(by-ay)-(y-ay)*(bx-ax);
      const dot=(x-ax)*(x-bx)+(y-ay)*(y-by);
      assert.ok(!(Math.abs(cross)<1e-12&&dot< -1e-12),'no vertex strictly inside an unsplit edge');
    }
  }
}

test('localized feature produces nonuniform conforming refinement and outward packed topology',()=>{
  const mesh=create(fixture());
  assert.ok(mesh.leaves.length>4);
  assert.ok(new Set(mesh.leaves.map(n=>n.depth)).size>1,'not a uniform-density retry');
  topology(mesh);
  assert.ok(Object.isFrozen(mesh)&&Object.isFrozen(mesh.anchor)&&Object.isFrozen(mesh.rectangle));
  assert.ok(Object.isFrozen(mesh.leaves)&&mesh.leaves.every(Object.isFrozen));
  assert.ok(mesh.boundedPositionErrorMeters<=.25);
  assert.equal(mesh.boundedPositionErrorMeters,mesh.geometricErrorMeters+mesh.maxPackingErrorMeters);
  assert.ok(mesh.maxPackingErrorMeters<=mesh.packingReserveMeters);
});

test('dense barycentric actual piecewise source vs packed fan stays inside returned position bound',()=>{
  const o=fixture(),mesh=create(o),uv=mesh.sourceCoordinates,p=mesh.positions;
  let worst=0,witnesses=0;
  for(let at=0;at<mesh.indices.length;at+=3){
    const ids=Array.from(mesh.indices.subarray(at,at+3));
    for(let i=0;i<=10;i++)for(let j=0;j<=10-i;j++){
      const weights=[i/10,j/10,(10-i-j)/10];
      const x=ids.reduce((sum,id,k)=>sum+uv[id*2]*weights[k],0),y=ids.reduce((sum,id,k)=>sum+uv[id*2+1]*weights[k],0);
      const exact=point(o,x,y),local=exact.map((value,k)=>value-[mesh.anchor.x,mesh.anchor.y,mesh.anchor.z][k]);
      const interpolated=[0,1,2].map(k=>ids.reduce((sum,id,n)=>sum+p[id*3+k]*weights[n],0));
      const error=Math.hypot(...local.map((value,k)=>value-interpolated[k]));
      worst=Math.max(worst,error);witnesses++;
      assert.ok(error<=mesh.boundedPositionErrorMeters,'continuous-source barycentric witness exceeds returned bound');
    }
  }
  assert.ok(witnesses>1000&&worst>0);
});

test('owned snapshot, source vertices within numeric allowance and stable detached metadata',()=>{
  const o=fixture(),before=structuredClone(o),mesh=create(o),positions=mesh.positions.slice(),coords=mesh.sourceCoordinates;
  for(let i=0;i<coords.length;i+=2){
    const p=point(before,coords[i],coords[i+1]);
    // Independent weighted interpolation and producer nested mix need not have
    // identical f64 last bits; retain the measured packing bound plus 10 nm.
    for(let k=0;k<3;k++)assert.ok(Math.abs(mesh.positions[i/2*3+k]-(p[k]-[mesh.anchor.x,mesh.anchor.y,mesh.anchor.z][k]))
      <=mesh.maxPackingErrorMeters+1e-8);
  }
  assert.deepEqual(o,before,'no caller mutation');
  o.grid.samples.fill(1e8);o.grid.origin.fill(0);o.grid.step.fill(1);o.rectangle.x1=1;o.generation='changed';
  assert.deepEqual(mesh.positions,positions);assert.equal(mesh.rectangle.x1,8);assert.equal(mesh.generation,before.generation);
  const other=create(before);mesh.positions.fill(0);mesh.indices.fill(0);mesh.sourceCoordinates.fill(0);
  assert.deepEqual(other.positions,positions,'outputs do not alias independent cook');
});

test('flat source, subrectangle and continuous dateline domain remain conforming',()=>{
  const o=fixture();o.grid.samples.fill(-25);o.rectangle={x0:1,y0:2,x1:7,y1:5};o.positionErrorMeters=2;
  const mesh=create(o);topology(mesh);
  assert.ok(mesh.leaves.every(n=>n.x0>=1&&n.x1<=7&&n.y0>=2&&n.y1<=5));
  assert.ok(mesh.sourceCoordinates.some((value,index)=>index%2===0&&o.grid.origin[0]+value*o.grid.step[0]>180));
});

test('invalid schema, payload, radial domain and resource/refinement budgets fail closed',()=>{
  if(typeof SharedArrayBuffer!=='undefined'){
    const shared=fixture();shared.grid.samples=new Float64Array(new SharedArrayBuffer(shared.grid.samples.byteLength));
    assert.throws(()=>create(shared),/shared storage/);
  }
  const mutations=[o=>o.grid.horizontalCrs=3857,o=>o.grid.verticalCrs=0,o=>o.grid.grid='PixelIsArea',
    o=>o.grid.width=1026,o=>o.grid.samples=new Float64Array(2),o=>o.grid.samples[3]=NaN,
    o=>o.grid.samples[0]=-o.radius,o=>o.radius=Infinity,o=>o.radius=0,
    o=>o.grid.step[0]=-1,o=>o.grid.step[1]=0,o=>o.grid.origin[1]=86,
    o=>o.rectangle.x0=.5,o=>o.rectangle.x1=9,o=>o.rectangle.y1=o.rectangle.y0,
    o=>o.positionErrorMeters=0,o=>o.positionErrorMeters=NaN,o=>o.positionErrorMeters=1e-20,
    o=>o.maxLeaves=0,o=>o.maxLeaves=32769,o=>o.maxDepth=-1,o=>o.maxDepth=25,
    o=>o.generation='',o=>o.generation='x'.repeat(1025),o=>o.generation='bad\n'];
  for(const mutate of mutations){const o=fixture();mutate(o);assert.throws(()=>create(o));}
  assert.throws(()=>create({...fixture(),maxLeaves:1}),/budget/);
  assert.throws(()=>create({...fixture(),maxDepth:0}),/budget/);
  const o=fixture();o.radius=Number.MAX_VALUE;o.grid.samples.fill(Number.MAX_VALUE);
  assert.throws(()=>create(o),/radial/);
});
