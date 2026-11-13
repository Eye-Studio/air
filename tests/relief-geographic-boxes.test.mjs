import test from 'node:test';
import assert from 'node:assert/strict';
import {createReliefGeographicBoxProducer as create} from '../engine/world/relief-geographic-boxes.mjs';
const packet=()=>{const p=new Float32Array(16+8*4);p.set([1,1,8,4,-100,100,2,20,-20]);for(let i=16;i<p.length;i++)p[i]=(i-16)*2-30;return p;};
test('geographic producer encloses all contributing parent nodes and snapshots input',()=>{
  const p=packet(),owner=create(p,{bodyRadius:6371000});p.fill(999);
  const r=owner.build({latitude:[-10,10],longitude:[179,181],rows:2,columns:2});
  assert.equal(r.boxes.length,4);assert.equal(r.sourceCoverageCertified,false);assert.ok(r.nodesVisited>0);
  for(const b of r.boxes){assert.ok(b.height[0]<=0);assert.ok(b.height[1]>=16);assert.ok(b.min.every(Number.isFinite));}
});
test('cell count limits and malformed source fail before returning partial geometry',()=>{
  const owner=create(packet(),{bodyRadius:6371000});
  assert.throws(()=>owner.build({latitude:[0,1],longitude:[0,1],rows:100,columns:100}));
  assert.throws(()=>create(new Float32Array(16),{bodyRadius:6371000}));
});

test('fine-tile bilinear neighbors remain covered across wrapped longitude',()=>{
  const base=packet(),offset=base.length,p=new Float32Array(offset+602*602);p.set(base);
  p[9]=offset;p[10]=602;p[11]=35;p[12]=12;p[13]=.5;p[14]=10800;
  p[offset+301*602+301]=1000;
  const owner=create(p,{bodyRadius:6371000});
  for(const longitude of [[-.01,.01],[359.99,360.01]]){
    const r=owner.build({latitude:[24.99,25.01],longitude,rows:1,columns:1});
    assert.ok(r.boxes[0].height[1]>=1000);
  }
  const outside=owner.build({latitude:[0,1],longitude:[100,101],rows:1,columns:1});
  assert.ok(outside.boxes[0].height[1]<1000);
});
