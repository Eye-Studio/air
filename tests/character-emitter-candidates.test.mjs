import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterEdgeTopology, getCharacterEdgeTopologySnapshot } from '../engine/character/shadow-edge-topology.mjs';
import { characterFaceEmitterSign, createCharacterEmitterEdgeClassifier } from '../engine/character/line-silhouette-candidates.mjs';

const point = values => Float32Array.from(values);
const positions = point([0,0,0, 1,0,0, 0,1,0, 0,0,1]);
const indices = Uint32Array.from([0,2,1, 0,1,3, 0,3,2, 1,2,3]);
const topology = () => createCharacterEdgeTopology(positions, indices);
const bits = new DataView(new ArrayBuffer(4));
function integer(value) {
  bits.setFloat32(0, value, true);
  const word = bits.getUint32(0, true), exponent = (word >>> 23) & 255;
  const mantissa = BigInt((word & 0x7fffff) | (exponent ? 0x800000 : 0));
  return (word >>> 31 ? -mantissa : mantissa) << BigInt(Math.max(0, exponent - 1));
}
function exactSign(a,b,c,p) {
  const [x,y,z] = [a,b,c].map(v => Array.from(v, (value,i) => integer(value)-integer(p[i])));
  const det = x[2]*(y[0]*z[1]-z[0]*y[1])+y[2]*(z[0]*x[1]-x[0]*z[1])+z[2]*(x[0]*y[1]-y[0]*x[1]);
  return det > 0n ? 1 : det < 0n ? -1 : 0;
}
function makeRandom(seed = 0x53494c48) {
  let state=seed;
  return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 2**32; };
}
const randomPoint = (scale,random) => point(Array.from({length:3}, () => (random()*2-1)*scale));

test('conservative float64 filter never contradicts exact BigInt float32 orientation', () => {
  const random=makeRandom();
  let strict = 0, uncertain = 0;
  for (let i=0; i<2400; i++) {
    const scale = [1e-30,1e-15,1,1e15,1e30][i%5];
    const a=randomPoint(scale,random), b=randomPoint(scale,random), c=randomPoint(scale,random);
    const p=i%7===0 ? a : randomPoint(scale,random);
    const sign=characterFaceEmitterSign(a,b,c,p);
    if (sign) { assert.equal(sign, exactSign(a,b,c,p), `case ${i}`); strict++; }
    else uncertain++;
  }
  assert.ok(strict>1900 && uncertain>300);
  const p=point([.1,.2,0]);
  assert.equal(characterFaceEmitterSign(point([0,0,0]),point([1,0,0]),point([0,1,0]),p),0);
});

test('point/segment candidates use owned topology and never equate empty candidates with clear visibility', () => {
  const t=topology(); t.edges.fill(0xffffffff); t.triangles.fill(0xffffffff); t.adjacentFaces.fill(0xffffffff);
  const classify=createCharacterEmitterEdgeClassifier(t).classify;
  const outside=classify(positions,point([4,4,4]),point([6,6,6]));
  assert.equal(outside.status,'ready'); assert.equal(outside.edgeCount,6);
  assert.equal(outside.edgeIds.length,3); assert.equal(outside.boundaryFaceIds.length,0);
  assert.equal(outside.requiresReceiverSeed,true);
  const saved=outside.edgeIds.slice();
  const inside=classify(positions,point([.1,.1,.1]),point([.2,.2,.2]));
  assert.equal(inside.edgeIds.length,0); assert.equal(inside.requiresReceiverSeed,true);
  assert.deepEqual(outside.edgeIds,saved,'later calls cannot overwrite accepted candidate snapshots');
  assert.throws(()=>createCharacterEmitterEdgeClassifier({...t}),/Unowned/);
});

test('targeted cancellation and mixed exponents retain uncertainty rather than guess a side', () => {
  const random=makeRandom(0x504c414e);
  const n=2**23;
  for(const exponent of [-90,0,90]) {
    const scale=2**exponent;
    const a=point([n,n-1,n-2].map(x=>x*scale));
    const b=point([n-1,n-2,n-3].map(x=>x*scale));
    const c=point([n-2,n-3,n-3].map(x=>x*scale));
    const p=point([0,0,0]);
    assert.notEqual(exactSign(a,b,c,p),0,'integer determinant is nonzero despite near coplanarity');
    assert.equal(characterFaceEmitterSign(a,b,c,p),0,'uncertain cancellation must retain edges');
  }
  for(let i=0;i<600;i++) {
    const vectors=Array.from({length:4},()=>point(Array.from({length:3},()=>
      (random()*2-1)*2**[-140,-70,0,70,120][Math.floor(random()*5)])));
    const sign=characterFaceEmitterSign(...vectors);
    if(sign)assert.equal(sign,exactSign(...vectors),`mixed case ${i}`);
  }
});

const sub=(a,b)=>a.map((x,i)=>x-b[i]);
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const vertex=i=>Array.from(positions.slice(i*3,i*3+3));
// Independent finite Moller-Trumbore predicate, not the face sign filter.
function segmentHit(p,light,a,b,c) {
  const ray=sub(light,p), e1=sub(b,a), e2=sub(c,a), h=cross(ray,e2), determinant=dot(e1,h);
  if(Math.abs(determinant)<1e-12)return false;
  const s=sub(p,a), u=dot(s,h)/determinant, q=cross(s,e1), v=dot(ray,q)/determinant, t=dot(e2,q)/determinant;
  return u>=0 && v>=0 && u+v<=1 && t>1e-7 && t<1-1e-7;
}
const blocked=(p,light)=>Array.from({length:4},(_,f)=>segmentHit(p,light,...Array.from(indices.slice(f*3,f*3+3),vertex))).some(Boolean);

test('seeded actual shadow-boundary edge events are retained; emitter-face crossings are separate', () => {
  const random=makeRandom(0x45444745);
  const t=topology(), snapshot=getCharacterEdgeTopologySnapshot(t), classifier=createCharacterEmitterEdgeClassifier(t);
  let transitions=0, crossings=0, missedByEndpointOnly=0;
  for(let i=0;i<700;i++) {
    const a=randomPoint(3,random),b=randomPoint(3,random),p=Array.from(randomPoint(3,random));
    const result=classifier.classify(positions,a,b), kept=new Set(result.edgeIds), faces=new Set(result.boundaryFaceIds);
    for(let face=0;face<4;face++) {
      if(segmentHit(Array.from(a),Array.from(b),...Array.from(indices.slice(face*3,face*3+3),vertex))) {
        assert.ok(faces.has(face)); crossings++;
      }
    }
    for(let edge=0;edge<6;edge++) {
      const v0=vertex(snapshot.edges[edge*4]), v1=vertex(snapshot.edges[edge*4+1]);
      const plane=cross(sub(v0,p),sub(v1,p)), h=dot(plane,sub(Array.from(a),p)), slope=dot(plane,sub(Array.from(b),Array.from(a)));
      if(Math.abs(slope)<1e-10)continue;
      const time=-h/slope;
      if(time<1e-4 || time>1-1e-4)continue;
      const at=time=>Array.from(a,(value,j)=>value+(b[j]-value)*time);
      const ray=sub(at(time),p), e=sub(v1,v0), rhs=sub(v0,p), n=cross(ray,e), denominator=dot(n,n);
      if(denominator<1e-10)continue;
      const depth=dot(cross(rhs,e),n)/denominator, along=dot(cross(rhs,ray),n)/denominator;
      if(depth<=1e-5 || depth>=1-1e-5 || along<=1e-5 || along>=1-1e-5)continue;
      if(blocked(p,at(time-1e-5))!==blocked(p,at(time+1e-5))) {
        assert.ok(kept.has(edge), `omitted actual event ${i}/${edge}`); transitions++;
        const face0=snapshot.adjacentFaces[edge*2],face1=snapshot.adjacentFaces[edge*2+1];
        const signAtA=face=>characterFaceEmitterSign(...Array.from(indices.slice(face*3,face*3+3),v=>point(vertex(v))),a);
        const sign=signAtA(face0);
        if(sign!==0 && sign===signAtA(face1)) missedByEndpointOnly++;
      }
    }
  }
  assert.ok(transitions>20 && crossings>20,`nonvacuous: ${transitions} transitions/${crossings} crossings`);
  assert.ok(missedByEndpointOnly>5,'negative endpoint-only classifier must lose real transitions');
});

test('unsupported/open or divergent seams reject rather than publish an empty clear list', () => {
  const open=createCharacterEdgeTopology(positions,indices.slice(0,9));
  assert.equal(createCharacterEmitterEdgeClassifier(open).classify(positions,point([2,2,2]),point([3,3,3])).status,'unsupported-topology');
  const seam=point([...positions,...positions.slice(0,3)]), split=indices.slice(); split[0]=4;
  const c=createCharacterEmitterEdgeClassifier(createCharacterEdgeTopology(seam,split));
  seam[12]=.01;
  const result=c.classify(seam,point([2,2,2]),point([3,3,3]));
  assert.equal(result.status,'pose-mismatch'); assert.equal(result.edgeIds,null);
  assert.throws(()=>characterFaceEmitterSign(point([NaN,0,0]),point([0,0,0]),point([1,1,1]),point([2,2,2])),/finite/);
});
