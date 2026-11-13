import test from 'node:test';
import assert from 'node:assert/strict';
import {planSolarCasterReach as plan} from '../engine/world/solar-caster-reach.mjs';
const R=6371000;
test('vertical Sun derives required extent rather than assuming local patch suffices',()=>{
  const p=plan({center:[0,R+400,0],radius:100,bodyRadius:R,maximumHeight:10000,sunDirection:[0,1,0]});
  assert.equal(p.admitted,true);assert.ok(p.maximumDistanceMeters>=9700&&p.maximumDistanceMeters<9700.001);
  assert.equal(p.sourceCoverageCertified,false);assert.equal(p.gpuCoverageCertified,false);
});
test('conservative reach contains independent sphere exits across a receiver ball',()=>{
  for(const elevation of [5,15,45,90]){
    const a=elevation*Math.PI/180,sun=[Math.cos(a),Math.sin(a),0],center=[0,R+400,0],radius=100;
    const p=plan({center,radius,bodyRadius:R,maximumHeight:10000,sunDirection:sun});assert.equal(p.admitted,true);
    for(let i=0;i<96;i++){
      const z=1-2*(i+.5)/96,angle=i*2.399963229728653;
      const delta=[Math.sqrt(1-z*z)*Math.cos(angle)*radius,z*radius,Math.sqrt(1-z*z)*Math.sin(angle)*radius];
      const origin=center.map((v,k)=>v+delta[k]),b=origin.reduce((s,v,k)=>s+v*sun[k],0);
      const c=origin.reduce((s,v)=>s+v*v,0)-(R+10000)**2;
      const t=-b+Math.sqrt(b*b-c);assert.ok(t>=0&&t<=p.maximumDistanceMeters);
      for(const step of [0,t])for(let k=0;k<3;k++){
        const offset=delta[k]+sun[k]*step;
        assert.ok(offset>=p.offsetBounds.min[k]&&offset<=p.offsetBounds.max[k]);
      }
    }
  }
});
test('horizon/night remain unknown; outward domains above envelope need no caster reach',()=>{
  const base={center:[0,R+400,0],radius:100,bodyRadius:R,maximumHeight:10000};
  for(const sunDirection of [[1,0,0],[0,-1,0]])assert.equal(plan({...base,sunDirection}).admitted,false);
  assert.equal(plan({...base,center:[0,R+20000,0],sunDirection:[0,1,0]}).maximumDistanceMeters,0);
  assert.throws(()=>plan({...base,sunDirection:[0,0,0]}));
  assert.throws(()=>plan({...base,radius:-1,sunDirection:[0,1,0]}));
});
