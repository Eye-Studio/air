import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalVirtualRayIntervals} from '../engine/world/canonical-virtual-ray-interval.mjs';
import {proposeParentNormalPrefix as propose} from '../engine/world/parent-normal-prefix-proposal.mjs';

const fixture=(extra={})=>({cameraPosition:[0,0,0],bodyCenter:[-1000,-2000,-6371000],
  bodyRadius:6371000,cameraHeight:0,origin:[0,0,0],direction:[-1,0,0],t0:0,t1:10000,...extra});

test('proposal uses actual at-start canonical intervals and half earliest crossing',()=>{
  const args=fixture({direction:[-1,-4,0],t0:10}),start=canonicalVirtualRayIntervals({...args,t1:args.t0});
  const result=propose(args),span=start[1].min/4;
  assert.equal(result.status,'proposed');assert.equal(result.axis,'y');
  assert.equal(result.crossingSpan,span);assert.equal(result.t1,args.t0+span*.5);
  assert.deepEqual(result.startBounds,start);
  assert.equal(result.gpuCertified,false);assert.equal(result.clearanceCertified,false);
  assert.equal(result.field,undefined);assert.equal(result.clear,undefined);
});

test('negative-axis approach and positive Z approach are included; end clamps to original interval',()=>{
  const negative=fixture({bodyCenter:[1000,2000,-6371000],direction:[1,0,0]});
  const n=propose(negative),start=canonicalVirtualRayIntervals({...negative,t1:0});
  assert.equal(n.status,'proposed');assert.equal(n.axis,'x');assert.equal(n.crossingSpan,-start[0].max);
  const z=propose(fixture({direction:[0,0,-1],t1:1e7}));
  assert.equal(z.status,'proposed');assert.equal(z.axis,'z');
  const clamped=propose(fixture({t0:1,t1:2}));
  assert.equal(clamped.status,'proposed');assert.equal(clamped.t0,1);assert.equal(clamped.t1,2);
});

test('original invalid interval rejects before singleton override',()=>{
  for(const extra of [{t1:NaN},{t1:Infinity},{t1:-Infinity},{t0:NaN},{t0:-1},
    {t0:2,t1:1},{t1:10000001},{t0:10000001,t1:10000001}])
    assert.throws(()=>propose(fixture(extra)),/original prefix interval/);
});

test('non-F32 metadata and unsupported initial domains never produce a proposal',()=>{
  for(const extra of [{origin:[.1,0,0]},{direction:[-.1,0,0]},{bodyRadius:6371000.1},
    {cameraHeight:.1},{cameraPosition:[NaN,0,0]},{direction:[-1,,0]},
    {bodyCenter:[0,-2000,-6371000]},{bodyCenter:[-1000,0,-6371000]},
    {bodyCenter:[-1000,-2000,6371000]},{bodyCenter:[0,0,0]}]){
    const r=propose(fixture(extra));assert.equal(r.status,'unknown');
    assert.equal(r.t1,undefined);assert.equal(r.gpuCertified,false);assert.equal(r.clearanceCertified,false);
  }
});

test('zero/away directions and unsplittable spans are unknown',()=>{
  for(const extra of [{direction:[0,0,0]},{direction:[1,1,1]},
    {t0:100,t1:100}]){
    const r=propose(fixture(extra));assert.equal(r.status,'unknown');assert.ok(Object.isFrozen(r));
  }
  const tiny=propose(fixture({direction:[-Math.fround(2**-149),0,0]}));
  assert.equal(tiny.status,'proposed');assert.equal(tiny.t1,10000);
  assert.ok(Number.isFinite(tiny.crossingSpan));assert.equal(tiny.clearanceCertified,false);
});

test('inputs remain untouched and returned proposal is a deeply frozen snapshot',()=>{
  const input=fixture(),before=structuredClone(input),r=propose(input);
  assert.deepEqual(input,before);assert.equal(r.status,'proposed');
  assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.startBounds)&&r.startBounds.every(Object.isFrozen));
  const snapshot=JSON.stringify(r);input.direction.fill(0);input.origin.fill(50);
  assert.equal(JSON.stringify(r),snapshot);
  assert.throws(()=>{r.startBounds[0].min=0;});assert.throws(()=>{r.t1=1e7;});
});
