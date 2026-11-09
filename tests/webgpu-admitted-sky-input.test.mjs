import test from 'node:test';
import assert from 'node:assert/strict';
import {createAdmittedSkyInputPacker} from '../rhi/webgpu-admitted-sky-input.mjs';
import {packSkyRadianceFieldInput} from '../rhi/webgpu-sky-radiance-input.mjs';
const descriptor=()=>({enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,
  bodyId:'body',modelRevision:'model',bodyCenter:[1e9,-6371000,2e9],radius:6371000,
  anchor:[1e9+0.01,10,2e9],east:[1,0,0],up:[0,1,0],north:[0,0,1],
  sunDirection:[Math.SQRT1_2,Math.SQRT1_2,0],sunIntensity:36,atmosphereDensity:1,atmosphereThickness:1,resolution:[64,32]});
const configuration=()=>({capabilities:{worldGeometry:true,globalRelief:false,cloudTransport:false},
  qualification:{modelRevision:'model',bodyId:'body',radius:6371000,atmosphereDensity:1,atmosphereThickness:1,
    resolution:[64,32],anchorAltitudeRange:[9.99,10.01],radiusMeters:16,upOffsetRange:[-4,4],sunElevationRange:[2,89]}});

test('admitted metadata uses only spare lanes of the unchanged 80-byte packet',()=>{
  const pack=createAdmittedSkyInputPacker(configuration()),s=descriptor(),origin=[1e9,0,2e9];
  const p=pack(s,origin,32,true),old=packSkyRadianceFieldInput(s,origin,16,true);
  assert.equal(p.byteLength,80); assert.equal(p[17],16);
  assert.ok(p[3]>=Math.sin(2*Math.PI/180));assert.ok(p[7]<=Math.sin(89*Math.PI/180));
  assert.equal(p[11],1);assert.equal(p[15],1);assert.equal(p[18],-4);assert.equal(p[19],4);
  for(let i=0;i<20;i++)if(![3,7,11,15,18,19].includes(i))assert.equal(p[i],old[i]);
  assert.equal(pack(s,origin,8,true)[17],8);
});

test('F32 domain bounds never widen the trusted qualification',()=>{
  const config=configuration();config.qualification.radiusMeters=15.9999999;
  config.qualification.upOffsetRange=[-3.9999999,3.9999999];
  const p=createAdmittedSkyInputPacker(config)(descriptor(),[1e9,0,2e9],32,true);
  assert.ok(p[17]<=15.9999999);assert.ok(p[18]>=-3.9999999);assert.ok(p[19]<=3.9999999);
});

test('qualification is snapshotted and rejected frames return null instead of staged stale data',()=>{
  const config=configuration(),pack=createAdmittedSkyInputPacker(config),s=descriptor();
  config.qualification.radiusMeters=32;config.qualification.upOffsetRange[1]=8;
  assert.equal(pack(s,[1e9,0,2e9],32,true)[17],16);
  assert.equal(pack(s,[1e9,0,2e9],32,true)[19],4);
  for(const change of [{sunDirection:[1,0,0]},{sunEnabled:false},{atmosphereEnabled:false},
    {atmosphereDensity:2},{modelRevision:'other'}])assert.equal(pack({...s,...change},[1e9,0,2e9],32,true),null);
  assert.equal(pack(s,[1e9,0,2e9],32,false),null);
  assert.throws(()=>pack(s,[1e9,0,2e9],NaN,true),/radius/);
});

test('qualification copying does not invoke getters or accept sparse/exotic objects',()=>{
  let calls=0;const config=configuration();Object.defineProperty(config.qualification,'radius',{enumerable:true,get(){calls++;return 6371000;}});
  assert.throws(()=>createAdmittedSkyInputPacker(config),/properties/);assert.equal(calls,0);
  const sparse=configuration();sparse.qualification.sunElevationRange=[,89];
  assert.throws(()=>createAdmittedSkyInputPacker(sparse),/Dense|accessors/);
});
