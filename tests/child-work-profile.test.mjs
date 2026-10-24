import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeChildTraversalWork} from '../engine/water/child-work-profile.mjs';
function fixture(){
  const u=new Uint32Array(4*32),f=new Float32Array(u.buffer);
  for(let i=0;i<4;i++){u.set([11,29,i+1,Math.floor(i/2)+1],i*32);u.set([11,29,i+1,0],i*32+24);}
  for(const [i,state,side,work] of [[0,1,1,[10,32,9,2]],[1,2,0,[3,5,3,1]]]){
    const at=i*32;u[at+5]=side;u[at+6]=1;u[at+7]=0x80000000|state;u[at+27]=state;
    f.set(work,at+20);f[at+31]=1;
  }
  u[2*32+6]=1;u[2*32+7]=0x80000000;return u;
}
const options={count:4,owner:11,serial:29};
test('child profile summarizes complete records, exclusions and invoked-but-unstarted queries',()=>{
  const u=fixture(),p=summarizeChildTraversalWork(u,options);
  assert.equal(p.invoked,3);assert.equal(p.excluded,1);assert.equal(p.started,2);assert.equal(p.unstarted,1);
  assert.deepEqual(p.states,{0:1,1:1,2:1});assert.equal(p.metrics.tested.total,37);assert.equal(p.metrics.precise.total,3);
  assert.deepEqual(p.sides,{reflection:1,transmission:2});assert.ok(Object.isFrozen(p.metrics.visits));
  const bigger=new Uint32Array(u.length+16);bigger.set(u,8);
  assert.deepEqual(summarizeChildTraversalWork(bigger.subarray(8,8+u.length),options),p);
  assert.equal(summarizeChildTraversalWork(new Uint32Array(),{...options,count:0}).records,0);
});
test('stale lineage, malformed publication and nonfinite/fractional/impossible work reject',()=>{
  for(const [word,value] of [[0,12],[1,28],[2,9],[3,99],[24,0],[7,9],[27,2],[2*32+7,0x80000003]]){
    const u=fixture();u[word]=value;assert.throws(()=>summarizeChildTraversalWork(u,options));
  }
  for(const [word,value] of [[20,NaN],[20,1.5],[20,257],[21,2049],[22,11],[23,33],[31,2],[31,0],[28,1],[3*32+20,1],[2*32+31,1]]){
    const u=fixture();new Float32Array(u.buffer)[word]=value;assert.throws(()=>summarizeChildTraversalWork(u,options));
  }
  for(const count of [-1,.5,NaN,1048577])assert.throws(()=>summarizeChildTraversalWork(fixture(),{...options,count}));
});
test('actual child outputs certify query states and preserve explicit post-clear rejection ambiguity',()=>{
  const u=fixture(),actual=u.slice();
  let p=summarizeChildTraversalWork(u,{...options,actualChildren:actual});
  assert.deepEqual(p.stateAgreement,{nonClearMatched:2,clearMatched:1,clearPostRejected:0});
  actual[27]=0;p=summarizeChildTraversalWork(u,{...options,actualChildren:actual});
  assert.equal(p.stateAgreement.clearPostRejected,1);
  actual[32+27]=0;assert.throws(()=>summarizeChildTraversalWork(u,{...options,actualChildren:actual}),/state mismatch/);
  actual[32+27]=2;actual[12]=99;assert.throws(()=>summarizeChildTraversalWork(u,{...options,actualChildren:actual}),/snapshot/);
});
