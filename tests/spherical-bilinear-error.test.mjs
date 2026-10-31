import test from 'node:test';
import assert from 'node:assert/strict';
import {boundSphericalBilinearQuad as bound} from '../engine/terrain/spherical-bilinear-error.mjs';

const mix = (a,b,t) => a*(1-t)+b*t;
const bilinear = (h,s,t) => mix(mix(h[0],h[1],t),mix(h[2],h[3],t),s);
function surface(o,s,t,height=bilinear(o.heights,s,t)) {
  const lat=mix(o.latitudeRadians[0],o.latitudeRadians[1],s),lon=mix(o.longitudeRadians[0],o.longitudeRadians[1],t);
  const r=o.radius+height;
  return [r*Math.cos(lat)*Math.sin(lon),r*Math.sin(lat),r*Math.cos(lat)*Math.cos(lon)];
}
const xyz = p => [p.x,p.y,p.z];
const distance = (a,b) => Math.hypot(...a.map((v,i)=>v-b[i]));
const combination = (vertices,weights) => [0,1,2].map(k=>vertices.reduce((sum,p,i)=>sum+p[k]*weights[i],0));
const base = () => ({radius:6371000,latitudeRadians:[.49,.48],longitudeRadians:[1.51,1.53],heights:[100,210,-30,460]});

test('dense pure-bilinear spheres: curvature, twist and both triangle diagonals',()=>{
  for(const o of [base(),{...base(),heights:[0,0,0,0]},
    {...base(),radius:50,heights:[-49,20,300,-20],latitudeRadians:[1,-.8],longitudeRadians:[-1,1]}]){
    const result=bound(o),q=result.corners.map(xyz);
    assert.equal(result.positionErrorMeters,result.curvatureMeters+result.twistMeters+result.arithmeticAllowanceMeters);
    for(let i=0;i<=48;i++)for(let j=0;j<=48;j++){
      const s=i/48,t=j/48,F=surface(o,s,t),Q=[0,1,2].map(k=>bilinear(q.map(v=>v[k]),s,t));
      assert.ok(distance(F,Q)<=result.curvatureMeters+result.arithmeticAllowanceMeters);
      const triangles=[s+t<=1?combination([q[0],q[1],q[2]],[1-s-t,t,s]):combination([q[1],q[2],q[3]],[1-s,1-t,s+t-1]),
        s<=t?combination([q[0],q[1],q[3]],[1-t,t-s,s]):combination([q[0],q[2],q[3]],[1-s,s-t,t])];
      for(const T of triangles){
        assert.ok(distance(Q,T)<=result.twistMeters+result.arithmeticAllowanceMeters);
        assert.ok(distance(F,T)<=result.positionErrorMeters);
      }
    }
  }
});

test('arbitrary conforming fan with inserted boundary samples uses doubled bound',()=>{
  const o={...base(),fan:true,heightErrorMeters:7},result=bound(o);
  const center=[.37,.61],ring=[[0,0],[0,.23],[0,1],[.68,1],[1,1],[1,.42],[1,0],[.17,0]];
  const actual=(s,t)=>surface(o,s,t,bilinear(o.heights,s,t)+7*Math.sin(11*s+3*t));
  assert.equal(result.positionErrorMeters,2*(7+result.curvatureMeters)+result.twistMeters+result.arithmeticAllowanceMeters);
  for(let k=0;k<ring.length;k++){
    const uv=[center,ring[k],ring[(k+1)%ring.length]],vertices=uv.map(([s,t])=>actual(s,t));
    for(let i=0;i<=24;i++)for(let j=0;j<=24-i;j++){
      const weights=[i/24,j/24,1-(i+j)/24],s=uv.reduce((v,p,n)=>v+p[0]*weights[n],0),t=uv.reduce((v,p,n)=>v+p[1]*weights[n],0);
      assert.ok(distance(actual(s,t),combination(vertices,weights))<=result.positionErrorMeters);
    }
  }
});

test('aligned piecewise bilinear source: vertex E encloses interior and coarse triangle error',()=>{
  const o=base(),rows=4,cols=7,nodes=[];
  let E=0;
  for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++){
    const s=y/rows,t=x/cols,error=(x===0||x===cols)&&(y===0||y===rows)?0:19*Math.sin(x*3+y*2);
    nodes.push(bilinear(o.heights,s,t)+error);E=Math.max(E,Math.abs(error));
  }
  const result=bound({...o,heightErrorMeters:E}),q=result.corners.map(xyz);
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++)for(let a=0;a<=8;a++)for(let b=0;b<=8;b++){
    const s=(y+a/8)/rows,t=(x+b/8)/cols;
    const heights=[nodes[y*(cols+1)+x],nodes[y*(cols+1)+x+1],nodes[(y+1)*(cols+1)+x],nodes[(y+1)*(cols+1)+x+1]];
    const h=bilinear(heights,a/8,b/8);
    assert.ok(Math.abs(h-bilinear(o.heights,s,t))<=E+1e-12);
    const T=s+t<=1?combination([q[0],q[1],q[2]],[1-s-t,t,s]):combination([q[1],q[2],q[3]],[1-s,1-t,s+t-1]);
    assert.ok(distance(surface(o,s,t,h),T)<=result.positionErrorMeters);
  }
});

test('unwrapped dateline, poles and tiny domains remain finite and frozen',()=>{
  for(const latitudeRadians of [[Math.PI/2,Math.PI/2-1e-6],[-Math.PI/2+1e-6,-Math.PI/2],[1e-12,0]]){
    const o={...base(),latitudeRadians,longitudeRadians:[Math.PI-.01,Math.PI+.01]},before=structuredClone(o),r=bound(o);
    assert.deepEqual(o,before);assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.corners)&&r.corners.every(Object.isFrozen));
    r.corners.forEach((p,i)=>assert.deepEqual(xyz(p),surface(o,i<2?0:1,i%2)));
    assert.ok(Number.isFinite(r.positionErrorMeters)&&r.arithmeticAllowanceMeters>0);
  }
  assert.ok(bound({...base(),longitudeRadians:[-4*Math.PI,-3*Math.PI]}).positionErrorMeters>0);
});

test('strict finite dimensions, radial positivity, boolean and bounded array shape',()=>{
  const mutations=[o=>o.radius=0,o=>o.radius=-1,o=>o.radius=Infinity,o=>o.radius='1',
    o=>o.heights=[-6371000,0,0,0],o=>o.heights[1]=NaN,o=>o.heights=Array(1e4).fill(0),
    o=>delete o.heights[2],o=>o.latitudeRadians=[0,0],o=>o.latitudeRadians=[0,1],
    o=>o.latitudeRadians=[Math.PI,0],o=>o.latitudeRadians=[0,-Math.PI],
    o=>o.longitudeRadians=[1,0],o=>o.longitudeRadians=[0,0],o=>o.longitudeRadians=[0,Math.PI+.01],
    o=>o.longitudeRadians=[-4*Math.PI-.01,-4*Math.PI],o=>o.longitudeRadians=[4*Math.PI,4*Math.PI+.01],
    o=>o.heightErrorMeters=-1,o=>o.heightErrorMeters=NaN,o=>o.heightErrorMeters='0',o=>o.fan=1];
  for(const mutate of mutations){const o=base();mutate(o);assert.throws(()=>bound(o));}
  for(const o of [null,undefined,[],42])assert.throws(()=>bound(o));
  const o=base();Object.defineProperty(o,'radius',{get(){assert.fail('getter executed');}});assert.throws(()=>bound(o),/data properties/);
});

test('overflow rejected rather than returning infinity or a false bound',()=>{
  assert.throws(()=>bound({...base(),radius:1e308,heights:[1e308,0,0,0]}),/radial/);
  assert.throws(()=>bound({...base(),radius:1e308,latitudeRadians:[Math.PI/2,-Math.PI/2],longitudeRadians:[0,Math.PI]}),/overflow/);
  assert.throws(()=>bound({...base(),heightErrorMeters:Number.MAX_VALUE,fan:true}),/overflow/);
  const tiny=bound({...base(),radius:1e-300,heights:[0,0,0,0]});
  assert.ok(tiny.positionErrorMeters>0&&Number.isFinite(tiny.positionErrorMeters));
});
