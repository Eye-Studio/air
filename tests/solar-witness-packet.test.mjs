import test from 'node:test';
import assert from 'node:assert/strict';
import {packSolarWitness,unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';
import {readSolarPixelWitnessRequest} from '../rhi/solar-sky-comparison.mjs';

function capture(){return {metadata:{serial:443,uniforms:[1,2,3]},width:788,height:559,analysis:{status:'FAIL'},witness:{x:346,y:202,
  resources:{uniform:new Uint8Array(496).fill(1),terrain:new Uint8Array(64).fill(2),relief:new Uint8Array(128).fill(3)},
  sources:{baseline:'canonical WGSL',candidate:'changed WGSL'},arms:Object.fromEntries(['baseline','candidate'].map((name,i)=>
    [name,{record:new Uint8Array(384).fill(i+4),tile:{x:256,y:0,width:256,height:256},offset:384*(202*256+90),recordStride:384}]))}};}

test('AIRSOL01 retains exact inputs, both records and exact compiled source strings with checksums',async()=>{
  const input=capture(),packet=await packSolarWitness(input),decoded=await unpackSolarWitness(packet);
  assert.equal(new TextDecoder().decode(packet.subarray(0,8)),'AIRSOL01');
  assert.deepEqual(decoded.header.metadata,input.metadata);assert.deepEqual(decoded.header.pixel,{x:346,y:202});
  for(const name of ['uniform','terrain','relief'])assert.deepEqual(decoded.sections[name],input.witness.resources[name]);
  for(const name of ['baseline','candidate']){
    assert.deepEqual(decoded.sections[name+'-record'],input.witness.arms[name].record);
    assert.equal(new TextDecoder().decode(decoded.sections[name+'-wgsl']),input.witness.sources[name]);
    assert.equal(decoded.header.arms[name].offset,input.witness.arms[name].offset);
    assert.equal('record' in decoded.header.arms[name],false);
  }
  input.witness.resources.terrain.fill(9);assert.equal(decoded.sections.terrain[0],2);
});

test('packet corruption, trailing bytes, bad ABI and oversized headers fail closed',async()=>{
  const packet=await packSolarWitness(capture()),corrupted=packet.slice();corrupted[corrupted.length-1]^=1;
  await assert.rejects(unpackSolarWitness(corrupted),/checksum/);
  const extra=new Uint8Array(packet.length+1);extra.set(packet);await assert.rejects(unpackSolarWitness(extra),/trailing/);
  await assert.rejects(unpackSolarWitness(packet.subarray(1)),/Invalid/);
  const bad=capture();bad.witness.resources.uniform=new Uint8Array(492);await assert.rejects(packSolarWitness(bad),/ABI/);
  const huge=capture();huge.metadata={text:'a'.repeat(262144)};await assert.rejects(packSolarWitness(huge),/header budget/);
});

test('caller mutation during digest cannot mix packet bytes or metadata generations',async()=>{
  const input=capture(),pending=packSolarWitness(input);
  input.metadata.serial=999;input.witness.x=0;input.witness.resources.relief.fill(0);
  input.witness.arms.baseline.record.fill(0);input.witness.arms.baseline.tile.width=99;
  const packet=await pending,reading=unpackSolarWitness(packet);packet.fill(0);
  const result=await reading;
  assert.equal(result.header.metadata.serial,443);assert.equal(result.header.pixel.x,346);
  assert.equal(result.header.arms.baseline.tile.width,256);
  assert.equal(result.sections.relief[0],3);assert.equal(result.sections['baseline-record'][0],4);
});

test('pixel witness allocation requires explicit loopback diagnostic query, never LAN/public/default',()=>{
  for(const hostname of ['airengine.tech','192.168.2.80','localhost.evil'])assert.equal(readSolarPixelWitnessRequest({hostname,search:'?framePerf=1&solarSkyCompare=1&solarSkyWitness=346,202'}),null);
  for(const search of ['', '?solarSkyWitness=346,202','?framePerf=1&solarSkyCompare=1'])assert.equal(readSolarPixelWitnessRequest({hostname:'localhost',search}),null);
  assert.deepEqual(readSolarPixelWitnessRequest({hostname:'localhost',search:'?framePerf=1&solarSkyCompare=1&solarSkyWitness=346,202'}),{x:346,y:202});
  for(const value of ['-1,2','1.5,2','1','1,2,3','01,2','999999,2'])assert.throws(()=>readSolarPixelWitnessRequest({hostname:'localhost',search:'?framePerf=1&solarSkyCompare=1&solarSkyWitness='+value}),/coordinates/);
});
