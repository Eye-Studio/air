import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { analyzeAerialVolumeSnapshot } from '../tools/helpers/aerial-volume-snapshot-analysis.mjs';

function fixture() {
  const resources = {}, bytes = {}, metadata = { name: 'fixture', resources, sha256: {} };
  for (const [name, width, height, depth, format] of [['hit0',3,1,1,'rgba32float'],['hit2',3,1,1,'rgba16float'],
    ['field',4,1,3,'rgba32float'],['bounds',2,1,1,'r32uint'],['reasons',3,1,1,'rgba16float']]) {
    resources[name] = { width, height, depth, format, bytesPerRow:256, rowsPerImage:height, byteLength:256*height*depth };
    bytes[name] = Buffer.alloc(resources[name].byteLength);
  }
  for (const [name, size] of [['uniform',496],['water',16]]) { resources[name]={byteLength:size}; bytes[name]=Buffer.alloc(size); }
  bytes.uniform.writeFloatLE(2,0); bytes.uniform.writeFloatLE(1,4); bytes.uniform.writeFloatLE(1,8);
  bytes.reasons.writeUInt16LE(0x3c00,8+6); bytes.reasons.writeUInt16LE(0x4200,16); bytes.reasons.writeUInt16LE(0x3c00,16+6);
  bytes.bounds.writeUInt32LE(2,0); bytes.bounds.writeUInt32LE(1,4);
  for(const [at,marker] of [[0,4097],[256,4096]]) {
    bytes.field.writeFloatLE(marker,at+12);
    for(let c=0;c<3;c++) bytes.field.writeFloatLE(1,at+16+c*4);
  }
  const tag=()=>{for(const name of Object.keys(bytes))metadata.sha256[name]=createHash('sha256').update(bytes[name]).digest('hex');};
  tag(); return {metadata,bytes,tag,read:name=>Promise.resolve(bytes[name])};
}
test('counts real encoded reasons in the view rectangle and demanded/valid/skipped nodes',async()=>{
  const f=fixture(),r=await analyzeAerialVolumeSnapshot(f.metadata,f.read);
  assert.equal(r.pixels,2); assert.equal(r.offset,1); assert.equal(r.reasons.reused,1); assert.equal(r.reasons.invalidNode,1);
  assert.equal(r.reusedFractionOfEligible,.5);
  assert.deepEqual(r.nodes,{total:6,demanded:3,valid:2,invalidDemanded:1,skipped:3});
});
test('hashes, captured extents, written flags and stale markers fail closed',async()=>{
  for(const mutate of [
    f=>f.metadata.sha256.field='0',
    f=>{f.bytes.reasons.writeUInt16LE(0,8+6);f.tag();},
    f=>{f.bytes.field.writeFloatLE(1,512+12);f.tag();},
    f=>{f.bytes.uniform.writeFloatLE(3,8);f.tag();},
    f=>{f.bytes.water.writeFloatLE(1,0);f.bytes.water.writeFloatLE(1,4);f.tag();},
    f=>f.metadata.resources.reasons.format='r32uint',
  ]) {const f=fixture();mutate(f);await assert.rejects(analyzeAerialVolumeSnapshot(f.metadata,f.read));}
});
