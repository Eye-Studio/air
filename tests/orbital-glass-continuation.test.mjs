import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOrbitalInternalFixture as build,orbitalInternalCases as cases,referenceInternalEvent as reference,verifyOrbitalInternalReadback as verify} from '../tools/orbital-glass-continuation-fixture.mjs';

test('internal continuation conserves each flux channel across absorption, interface and opaque events',()=>{
  let tir=0;
  for(const c of cases()){
    const r=reference(c);
    for(let i=0;i<3;i++)assert.ok(Math.abs(r.outgoingFlux[i]+r.pendingFlux[i]+r.absorbed[i]+r.opaque[i]-c.flux[i])<2e-15);
    if(c.status===1){
      assert.equal(r.feature,3-c.feature);assert.equal(r.opticalDistance,c.glass*r.distance);
      if(r.outgoingFlux.every(v=>v===0))tir++;
    }
    if(c.status===2||c.status===0){assert.deepEqual(r.pendingFlux,c.flux);assert.deepEqual(r.point,c.point);assert.equal(r.distance,0);}
    if(c.status===3){assert.deepEqual(r.pendingFlux,[0,0,0]);assert.equal(r.distance,c.opaqueT);}
  }
  assert.ok(tir>0,'real TIR cases');
});

test('internal drop-pending negative changes only emitted math and preserves fixed oracle/input',()=>{
  const p=build(),n=build({negative:true});
  assert.deepEqual(n.inputs,p.inputs);assert.deepEqual(n.expected,p.expected);assert.deepEqual(n.names,p.names);
  assert.equal(n.shader.replace('result.pendingFlux = vec3f(0.0);\n  result.absorbedFlux',
    'result.pendingFlux = surviving * sample.fresnel;\n  result.absorbedFlux'),p.shader);
});

test('explicit raw-readback limits reject flux drift, energy loss, bad direction and metadata',()=>{
  const f=build(),r={names:f.names,actual:f.expected.flatMap(row=>[row,row.slice()])};
  assert.equal(verify(r).maxFluxError,0);
  for(const [row,component,delta]of [[1,1,.000002],[13,3,3e-7],[9,0,1e-5],[1,0,1]]){
    const changed=structuredClone(r);changed.actual[row][component]+=delta;
    assert.throws(()=>verify(changed));
  }
});
