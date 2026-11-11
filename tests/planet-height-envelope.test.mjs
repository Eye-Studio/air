import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPlanetHeightEnvelopes} from '../engine/world/planet-height-envelope.mjs';
import {composeHeightEnvelope} from '../engine/world/height-envelope.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';

const rect=(w,h)=>({x0:0,y0:0,x1:w,y1:h});
function packet(){
  const d=20,c=d+49,p=new Float32Array(c+49);p.set([4,1,2,2,0,400,2,100,100]);p[15]=d;p.fill(100,16,20);
  for(const [at,value]of [[d,200],[c,300]]){p[at]=1;p[at+2]=at+40;p[at+4+7]=3;p[at+4+11]=3;p[at+4+18]=1;p[at+4+19]=-1;p[at+4+28]=1;p[at+4+29]=3855;p.fill(value,at+40,at+49);}
  p[d+37]=c;return p;
}
const all={parentRect:rect(2,2),actorRect:rect(3,3),cameraRect:rect(3,3)};
test('actual v4 algebra can exceed every component: both details are not a convex mixture',()=>{
  const e=buildPlanetHeightEnvelopes(packet());
  assert.deepEqual(e.query({...all,actorWeight:[1,1],cameraWeight:[1,1],actorMask:[1,1]}),{min:400,max:400,nodesVisited:3});
  const r=e.query({...all,actorWeight:[0,1],cameraWeight:[0,1]});assert.equal(r.min,100);assert.equal(r.max,400);
  assert.equal(e.query({...all,actorWeight:[1,1]}).min,200);
  assert.equal(e.query({...all,actorWeight:[.5,.5],cameraWeight:[.25,.25],actorMask:[1,1]}).max,200);
});
test('absent details do not load data; snapshots and frame metadata cannot be mutated by callers',()=>{
  const p=packet(),e=buildPlanetHeightEnvelopes(p);p.fill(-10000);
  assert.throws(()=>e.query({parentRect:rect(2,2)}),/rectangle/,'Active detail is never silently disabled');
  const r=e.query({parentRect:rect(2,2),actorWeight:[0,0],cameraWeight:[0,0]});assert.deepEqual(r,{min:100,max:100,nodesVisited:1});
  assert.throws(()=>{e.frames.actor[0]=10;});assert.throws(()=>{e.components.parent.width=10;});
  assert.throws(()=>e.query({...all,actorMask:[-1,1]}));assert.throws(()=>e.query({...all,actorWeight:[1,0]}));
  assert.throws(()=>e.query({parentRect:rect(2,2),actorWeight:[0,1]}),/rectangle/);
  const grid=e.getGrid('parent');assert.ok(Object.isFrozen(grid));assert.ok(Object.isFrozen(grid.global));
  assert.equal(grid.query(rect(2,2)).min,100);assert.equal(e.getGrid('parent'),grid);
  for(const name of ['missing','__proto__','toString'])assert.throws(()=>e.getGrid(name),/known grid/);
});
test('coarse polar endpoints and fine smooth-blend envelopes stay inside conservative unions',()=>{
  const p=new Float32Array(20+602*602);p.set([1,1,2,2,0,100,2,-50,150,20,602,0,1,.5,10800,0]);p.fill(100,16,20);p.fill(50,20);
  const e=buildPlanetHeightEnvelopes(p),r=e.query({parentRect:rect(2,2),fineRect:rect(602,602),fineWeight:[0,1]});
  assert.equal(r.min,50);assert.equal(r.max,100);
  assert.equal(e.query({parentRect:{x0:0,y0:-1,x1:2,y1:1},fineWeight:[0,0]}).min,-50);
  assert.equal(e.query({parentRect:{x0:0,y0:1,x1:2,y1:3},fineWeight:[0,0]}).max,150);
});
test('malformed packet ranges and CRS reject before any rendering contract is assumed',()=>{
  for(const mutate of [p=>{p[15]=p.length;},p=>{p[3]=NaN;},p=>{p[20+4+29]=0;},p=>{p[20+37]=-1;},p=>{p[60]=Infinity;},
    p=>{p[0]=2;},p=>{p[20]=2;},p=>{p[20+1]=10;},p=>{p[20+37]=20;}]){
    const p=packet();mutate(p);assert.throws(()=>buildPlanetHeightEnvelopes(p));
  }
});
test('reference envelopes are explicitly not certificates for WGSL intermediate rounding',()=>{
  const p=2**-13,a=8192,c=-8192,box=x=>({min:x,max:x});
  const real=composeHeightEnvelope(box(p),box(a),box(c),{actorWeight:[1,1],cameraFactor:[1,1]});
  const rounded=Math.fround(a+Math.fround(c-p));
  assert.equal(real.min,-p);assert.equal(real.max,-p);assert.equal(rounded,0);
  assert.equal(buildPlanetHeightEnvelopes(packet()).gpuCertified,false);
});
test('real captured full v4 grids build once and bound independent rectangle extrema',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const raw=e.blob(e.archive.cases.attribution.files['probe/global-relief.bin']);
  const p=new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length)),tree=buildPlanetHeightEnvelopes(p);
  const d=p[15],c=p[d+37];assert.equal(tree.version,4);assert.equal(tree.components.actor.width,513);
  const ranges=[['parent',16,p[2],p[3]],['actor',d+40,513,513],['camera',c+40,513,513]];
  for(let n=0;n<16;n++){
    const boxes={},bounds=[];
    for(const[name,offset,w,h]of ranges){const x0=(n*31+1)%(w-9),y0=(n*19+2)%(h-9),b={x0,y0,x1:x0+8,y1:y0+8};boxes[name+'Rect']=b;
      let min=Infinity,max=-Infinity;for(let y=b.y0;y<b.y1;y++)for(let x=b.x0;x<b.x1;x++){min=Math.min(min,p[offset+y*w+x]);max=Math.max(max,p[offset+y*w+x]);}bounds.push([min,max]);}
    const r=tree.query({...boxes,fineWeight:[0,0],actorWeight:[0,1],cameraWeight:[0,1],actorMask:[0,1]});
    for(const P of bounds[0])for(const A of bounds[1])for(const C of bounds[2])for(const a of [0,1])for(const b of [0,1]){
      const h=P+a*(A-P)+b*(C-P);assert.ok(r.min<=h&&h<=r.max);
    }
  }
});
