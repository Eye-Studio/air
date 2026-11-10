import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {summarizeRegionalReflection} from '../tools/helpers/regional-reflection-witnesses.mjs';
const h=await loadRayTransport('specular'),manifest=h.manifest.buildSpecularTransportWGSL(h.ray,
  {maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,lineLighting:false,cloudTransport:false}).manifest;
const fixture=()=>{
  const frame=new Float32Array(128);frame[0]=3;frame[1]=2;frame[6]=6371003;frame[59]=3;frame[89]=6371000;
  const relief=new Float32Array(24+602*602);relief.set([1,1,4,2,-100,100,2,0,0,24,602,35,17,.5,10800,0]);
  const scratch=Buffer.alloc(6*384),primaryHit=Buffer.alloc(6*16),primaryColor=Buffer.alloc(6*8),primaryMaterial=Buffer.alloc(6*8);
  for(let i=0;i<6;i++){
    const at=i*384;for(const [offset,value]of [[0,1],[16,1],[20,1],[24,.5],[208+8,6371001],[224+8,-1],[240,i<3?1:-1],[296,i<2?1:0]])
      scratch.writeFloatLE(value,at+offset);
    primaryHit.writeFloatLE(10,i*16+12);primaryColor.writeUInt16LE(0x3800,i*8+6);
  }
  return {frame,relief,manifest,scratch,primaryHit,primaryColor,primaryMaterial};
};
test('witness decoder uses generated layouts, real reflection enable and fine geographic support',()=>{
  const f=fixture();assert.deepEqual(summarizeRegionalReflection(f),
    {spheres:6,active:6,hits:3,misses:3,fineHits:2,fineSupportHits:2});
  for(let i=0;i<6;i++)f.scratch.writeFloatLE(0,i*384+16);
  assert.equal(summarizeRegionalReflection(f).active,0,'opaque primary alone cannot qualify reflections');
});
test('invalid fine packet, ray and buffer extent reject rather than supplying witnesses',()=>{
  const f=fixture();f.scratch.writeFloatLE(NaN,224);assert.throws(()=>summarizeRegionalReflection(f));
  const other=fixture();other.relief[0]=3;assert.throws(()=>summarizeRegionalReflection(other));
  assert.throws(()=>summarizeRegionalReflection({...fixture(),scratch:Buffer.alloc(4)}));
});
