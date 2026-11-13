import test from 'node:test';
import assert from 'node:assert/strict';
import {canonicalShellInterval as bound} from '../engine/world/canonical-shell-interval.mjs';
const r=Math.fround;
const base={cameraPosition:[0,0,0],bodyCenter:[0,0,-6371400],bodyRadius:6371000,cameraHeight:400,
 maximumHeight:6300,origin:[0,0,2],direction:[0,0,1],minT:0,maxT:1e7};
function actual(a){
 const dot=(x,y)=>x.reduce((s,v,k)=>r(s+r(v*y[k])),0);
 const delta=a.cameraPosition.map((v,k)=>r(v-a.bodyCenter[k]));
 const len=r(Math.sqrt(dot(delta,delta))),up=delta.map(v=>r(v/len));
 const rel=a.origin.map((v,k)=>r(v-a.cameraPosition[k])),radial=dot(rel,up);
 const tangent=rel.map((v,k)=>r(v-r(up[k]*radial))),radius=r(a.bodyRadius+a.maximumHeight);
 const h=r(r(a.cameraHeight+radial)+r(a.bodyRadius-radius));
 const c=r(r(h*r(r(2*radius)+h))+dot(tangent,tangent));
 const b=r(r(r(radius+h)*dot(up,a.direction))+dot(tangent,a.direction)),aa=dot(a.direction,a.direction);
 const disc=r(r(b*b)-r(aa*c));if(disc<0)return null;
 const root=r(Math.sqrt(disc)),q=r(-b-(b>=0?root:-root));
 if(Math.abs(q)<1e-12)return [-b/aa,-b/aa];
 const x=r(q/aa),y=r(c/q);return [Math.min(x,y),Math.max(x,y)];
}
test('stable shell intervals enclose rounded roots for outward and inward rays',()=>{
 for(const sign of [-1,1])for(let i=0;i<100;i++){
  const angle=i*.007,a={...base,origin:[r(i*.2),r(i*.1),2],direction:[r(Math.sin(angle)),0,r(sign*Math.cos(angle))]};
  const result=bound(a),roots=actual(a);assert.equal(result.status,'bounded');assert.ok(roots);
  assert.ok(roots[0]>=result.entry.min&&roots[0]<=result.entry.max);
  assert.ok(roots[1]>=result.exit.min&&roots[1]<=result.exit.max);
  assert.equal(result.gpuCertified,false);
 }
});
test('forward segment clips caller limits rather than extending computation',()=>{
 const result=bound({...base,minT:10,maxT:100});assert.equal(result.status,'bounded');
 assert.equal(result.t0,10);assert.equal(result.t1,100);
});
test('degenerate and malformed rays do not invent finite coverage',()=>{
 assert.equal(bound({...base,direction:[0,0,0]}).status,'unknown');
 for(const extra of [{origin:[0,,2]},{direction:[NaN,0,1]},{minT:-1},{maxT:1e8}])
  assert.throws(()=>bound({...base,...extra}),RangeError);
});
