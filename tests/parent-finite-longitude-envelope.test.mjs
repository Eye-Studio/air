import test from 'node:test';
import assert from 'node:assert/strict';
import {interval} from '../engine/world/f32-coordinate-interval.mjs';
import {boundFiniteParentLongitude as bound} from '../engine/world/parent-finite-longitude-envelope.mjs';
import {boundParentRayCoordinates} from '../engine/world/parent-ray-coordinate-envelope.mjs';
const contains=(r,v)=>assert.ok(r.min<=v&&v<=r.max);
test('finite longitude model encloses quotient, normal fallback and mixed threshold branches',()=>{
  const F=Math.fround,k=2**-12;
  for(const x of [.5,.75,.92,1,2])for(const sign of [-1,1]){
    for(const factor of [0,1e-20,.99,1,1.01,2]){
      const y=F(sign*x*k*factor),r=bound(interval(y,y),interval(x,x));
      const v=Math.abs(y)<=x*k?F(y/x):F(Math.atan2(y,x));contains(r,v);
    }
    const endpoints=[F(sign*x*k*.9),F(sign*x*k*1.1)];
    const ordered=interval(Math.min(...endpoints),Math.max(...endpoints));
    const r=bound(ordered,interval(x,x));
    for(const v of [ordered.min,ordered.max])contains(r,Math.abs(v)<=x*k?F(v/x):F(Math.atan2(v,x)));
  }
});
test('canonical zero-domain refusal stays unchanged while explicit policy admits parent longitude',()=>{
  const args={cameraPosition:[0,0,6371100],bodyCenter:[0,0,0],bodyRadius:6371000,cameraHeight:100,
    origin:[0,200,6371100],direction:[1,0,0],t0:0,t1:10,width:4320,height:2160};
  assert.equal(boundParentRayCoordinates(args).status,'unknown');
  const changed=boundParentRayCoordinates({...args,finiteLongitude:true});
  assert.equal(changed.status,'bounded');assert.equal(changed.longitudePolicy,'finite-quotient-v1');
  assert.throws(()=>bound(interval(0,0),interval(.49,.51)),RangeError);
  assert.throws(()=>boundParentRayCoordinates({...args,finiteLongitude:1}),TypeError);
});
