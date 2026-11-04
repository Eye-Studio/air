import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { composeReliefInterests } from '../engine/terrain/relief-interests.mjs';
import { packFineParentDomainRelief } from '../engine/terrain/fine-parent-representation.mjs';
import { assertFineParentTraceTrailer } from '../engine/terrain/fine-parent-trace-admission.mjs';

const R=6371000;
function fine(base, x=37) {
  return createFineRelief(base,[0,1,2,3].map(i=>encodeReliefTile({x:(x+i%2)%72,y:8+Math.floor(i/2),northPole:0,southPole:0,
    values:new Float32Array(TILE_SIZE**2).fill(300)})),{x,y:8,radius:R});
}
function point(lon=10) {
  const values=new Float32Array(81).fill(400);
  return createPointHeightField(new Uint8Array(values.buffer),{width:9,height:9,origin:[lon-4/3600,45+4/3600],
    step:[1/3600,-1/3600],grid:'PixelIsPoint',dataType:'float32-le',horizontalCrs:4326,verticalCrs:3855,units:'metres'},{blendCells:2});
}
const base=decodeGlobalRelief(encodeGlobalRelief(4,2,new Float32Array(8).fill(100)));
const parent=fine(base),actor=createPointRelief(parent,point(),{radius:R});
const camera=createPointRelief(parent,point(10.1),{radius:R});
const pair=composePointReliefCamera(actor,camera,{radius:R});
const bits=a=>new Uint32Array(a.buffer,a.byteOffset,a.length);

test('fine render request is defensive; canonical bytes, null frame and physical sampling stay unchanged',()=>{
  const old=parent.gpuPacket(R), sampled=parent.sampleHeight(45,10);
  const next=packFineParentDomainRelief(parent,{radius:R,enabled:true});
  assert.equal(next.length,old.length+16);assert.equal(next[15],old.length);
  for(let i=0;i<old.length;i++)if(i!==15)assert.equal(bits(next)[i],bits(old)[i]);
  assertFineParentTraceTrailer(next,{offset:old.length});
  next.fill(0);assert.equal(parent.sampleHeight(45,10),sampled);
  assert.deepEqual(parent.gpuPacket(R),old);assert.deepEqual(parent.gpuPacket(R,null),old);
  assert.equal(packFineParentDomainRelief(parent,{radius:R,enabled:true})[15],old.length);
});

for(const [name,field] of [['single',actor],['pair',pair]])test(name+' point relocation preserves every height/frame/bound and fixes all pointers',()=>{
  const frame={bodyCenter:[1e12,-1e12,1e12],renderOrigin:[1e12+100,-1e12+200,1e12-300]};
  const old=field.gpuPacket(R,frame),next=packFineParentDomainRelief(field,{radius:R,frame,enabled:true});
  const d=old[15],nd=next[15], c=old[0]===4?old[d+37]:null;
  assert.equal(nd,d+16);assert.equal(next.length,old.length+16);
  for(let i=0;i<d;i++)if(i!==15)assert.equal(bits(next)[i],bits(old)[i]);
  assertFineParentTraceTrailer(next,{offset:d,limit:nd,parentBound:old[d+3]});
  const changed=new Set([d+1,d+2,...(c===null?[]:[d+37,c+1,c+2])]);
  for(let i=d;i<old.length;i++)if(!changed.has(i))assert.equal(bits(next)[i+16],bits(old)[i]);
  assert.equal(next[nd+1],d);assert.equal(next[nd+2],old[d+2]+16);
  if(c!==null){assert.equal(next[nd+37],c+16);assert.equal(next[c+17],d);assert.equal(next[c+18],old[c+2]+16);}
  assert.deepEqual(field.gpuPacket(R,frame),old);
});

test('disabled mode, overview and actual dual fine representation remain canonical',()=>{
  for(const field of [parent,actor,pair,base])assert.deepEqual(packFineParentDomainRelief(field,{radius:R}),field.gpuPacket(R));
  assert.deepEqual(packFineParentDomainRelief(base,{radius:R,enabled:true}),base.gpuPacket(R));
  const dual=composeReliefInterests(base,parent,fine(base,39),{radius:R});
  assert.equal(dual.gpuPacket(R)[0],2);
  assert.deepEqual(packFineParentDomainRelief(dual,{radius:R,enabled:true}),dual.gpuPacket(R));
});

test('unowned opt-in producers, cyclic ancestry and invalid policy fail closed',()=>{
  assert.throws(()=>packFineParentDomainRelief(parent,{radius:R,enabled:1}),TypeError);
  assert.throws(()=>packFineParentDomainRelief({gpuPacket:()=>parent.gpuPacket(R)},{radius:R,enabled:true}),/did not supply/);
  const cycle={gpuPacket:()=>actor.gpuPacket(R)};cycle.parentRelief=cycle;
  assert.throws(()=>packFineParentDomainRelief(cycle,{radius:R,enabled:true}),/Cyclic/);
});
