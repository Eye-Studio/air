import test from 'node:test';
import assert from 'node:assert/strict';
import {createSurfaceInterestSampler as create} from '../engine/terrain/surface-interest-sampler.mjs';
const body=()=>({center:{x:0,y:0,z:0},radius:6371000,geodeticModel:'sphere'});
function fixture(distance=100){let calls=0;const args={position:{x:0,y:0,z:0},forward:{x:0,y:0,z:2},body:body(),timeMs:0};
  const sampler=create({sample:(...received)=>{calls++;assert.strictEqual(received[0],args.position);assert.strictEqual(received[1],args.forward);
    assert.strictEqual(received[2],args.body);assert.strictEqual(received[3],args.surfaceRayQuery);
    return {distance,nested:{value:calls}};}});
  return {args,sampler,calls:()=>calls,run:()=>sampler.sample(args)};
}

test('60fps small motion stays near 10Hz; stationary results remain exact',()=>{
  const f=fixture();for(let i=0;i<60;i++){f.args.timeMs=i*1000/60;f.args.position.x=i*.005;f.run();}
  assert.ok(f.calls()>=9&&f.calls()<=10,String(f.calls()));
  const s=fixture();const first=s.run();s.args.timeMs=99;assert.deepEqual(s.run(),first);assert.equal(s.calls(),1);
  s.args.timeMs=100;s.run();assert.equal(s.calls(),2);
});

test('jumps, accumulated motion, turns and magnitude-independent direction',()=>{
  const f=fixture();f.run();f.args.timeMs=1;f.args.forward.z=100;f.run();assert.equal(f.calls(),1);
  f.args.position.x=.5;f.run();assert.equal(f.calls(),1);
  f.args.position.x=1;f.run();assert.equal(f.calls(),2);
  f.args.forward={x:.2,y:0,z:1};f.run();assert.equal(f.calls(),3);
  const near=fixture(2);near.run();near.args.position.x=.2;near.run();assert.equal(near.calls(),2);
});

test('query identity, body config and backwards time invalidate immediately',()=>{
  const f=fixture();f.run();f.args.surfaceRayQuery=()=>null;f.run();assert.equal(f.calls(),2);
  f.args.body.center.x=1;f.run();assert.equal(f.calls(),3);
  f.args.body.radius++;f.run();assert.equal(f.calls(),4);
  f.args.body.geodeticModel='wgs84';f.run();assert.equal(f.calls(),5);
  f.args.timeMs=-1;f.run();assert.equal(f.calls(),6);
  f.args.fovDegrees=120;f.run();assert.equal(f.calls(),6);
  f.args.timeMs=20;f.run();assert.equal(f.calls(),6);
  f.args.timeMs=10;f.run();assert.equal(f.calls(),7);
});

test('mutating caller vectors and returned results cannot alter stored thresholds',()=>{
  const f=fixture(2),first=f.run();first.distance=1e9;first.nested.value=-1;
  f.args.position.x=.1;const cached=f.run();assert.equal(cached.distance,2);assert.equal(cached.nested.value,1);
  cached.distance=1e9;f.args.position.x=.21;f.run();assert.equal(f.calls(),2);
  f.args.forward.x=1;f.run();assert.equal(f.calls(),3);
});

test('validation rejects zero/NaN directions, malformed body, time and options',()=>{
  assert.throws(()=>create({sample:null}));
  for(const intervalMs of [-1,0,1001,Infinity,NaN])assert.throws(()=>create({sample:()=>null,intervalMs}));
  for(const change of [a=>a.forward={x:0,y:0,z:0},a=>a.forward.x=NaN,a=>a.position.z=Infinity,
    a=>a.body.center.y=NaN,a=>a.body.radius=0,a=>a.body.geodeticModel='invalid',a=>a.timeMs=NaN,a=>a.surfaceRayQuery=null]){
    const f=fixture();change(f.args);assert.throws(()=>f.run());
  }
});
