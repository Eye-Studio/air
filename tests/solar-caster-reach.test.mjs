import test from 'node:test';
import assert from 'node:assert/strict';
import {planSolarCasterReach as plan} from '../engine/world/solar-caster-reach.mjs';
const R=6371000;

test('Sun magnitude cannot alter reach, including subnormal and near-overflow inputs',()=>{
  const base={center:[0,R+400,0],radius:100,bodyRadius:R,maximumHeight:10000};
  const expected=plan({...base,sunDirection:[1,1,0]});
  for(const magnitude of [Number.MIN_VALUE,1e-300,1e300,Number.MAX_VALUE]){
    assert.deepEqual(plan({...base,sunDirection:[magnitude,magnitude,0]}),expected);
  }
  assert.throws(()=>plan({...base,sunDirection:Array(3)}),TypeError);
  assert.throws(()=>plan({...base,center:Array(3),sunDirection:[0,1,0]}),TypeError);
});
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

test('rotated multi-scale receiver domains enclose independent Sun-ray exits',()=>{
  let seed=0x5a17;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  const unit=()=>{
    const z=2*random()-1,a=2*Math.PI*random(),r=Math.sqrt(1-z*z);
    return [r*Math.cos(a),r*Math.sin(a),z];
  };
  let checked=0;
  for(const bodyRadius of [1000,R,1e10])for(let domain=0;domain<32;domain++){
    const up=unit(),sun=unit(),radius=bodyRadius*1e-5;
    const center=up.map(v=>v*bodyRadius*1.0001),maximumHeight=bodyRadius*.01;
    const p=plan({center,radius,bodyRadius,maximumHeight,sunDirection:sun});
    if(!p.admitted)continue;
    const outer=bodyRadius+maximumHeight;
    for(let sample=0;sample<64;sample++){
      const delta=unit().map(v=>v*radius*random());
      const origin=center.map((v,k)=>v+delta[k]);
      const along=origin.reduce((sum,v,k)=>sum+v*sun[k],0);
      // Independent quadratic exit, rationalized to avoid subtracting large roots.
      const remaining=outer**2-origin.reduce((sum,v)=>sum+v*v,0);
      const exit=remaining/(Math.sqrt(along**2+remaining)+along);
      assert.ok(exit>=0&&exit<=p.maximumDistanceMeters);
      for(const t of [0,exit*.5,exit])for(let k=0;k<3;k++){
        const offset=delta[k]+sun[k]*t;
        assert.ok(offset>=p.offsetBounds.min[k]&&offset<=p.offsetBounds.max[k]);
      }
      checked++;
    }
  }
  assert.ok(checked>2000,'exercise admitted rotated domains, not only rejection');
});
