import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeHalf} from '../tools/helpers/half-float.mjs';
const zip=readFileSync(new URL('../docs/evidence/rocket-smoke-air-20261110/gpu.zip',import.meta.url));
assert.equal(zip.length,71747);
assert.equal(createHash('sha256').update(zip).digest('hex'),'8d612e4e3264acbb5c9084dfa26d6a368650c54df4174d7032fb6da837b21d48');
const files=unzipSync(zip),read=name=>{
 const value=files['rocket-smoke-air-gpu-20261110/'+name];assert.ok(value,name);return Buffer.from(value);};
test('retained production plume draw receives attenuated dawn radiance, not white albedo',()=>{
 const report=JSON.parse(read('report.json')),particles=JSON.parse(read('particles.json'));
 assert.deepEqual(report.errors,[]);assert.equal(report.records.length,5);
 for(const record of report.records){
  const bytes=read(record.name+'.bin');assert.equal(bytes.length,128*128*8);
  const center=Array.from({length:4},(_,k)=>decodeHalf(bytes.readUInt16LE((64*128+64)*8+k*2)));
  assert.deepEqual(center,record.center);
 }
 const bare=particles.find(p=>p.name==='dawn-unattenuated').particles[0];
 const air=particles.find(p=>p.name==='dawn-air').particles[0];
 assert.deepEqual(air.position,bare.position);assert.equal(air.opacity,bare.opacity);
 assert.ok(air.color[0]<bare.color[0]*.05);assert.ok(air.color[2]<air.color[0]*.05);
 for(const p of particles.find(p=>p.name==='night-cutoff').particles)assert.deepEqual(p.color,[0,0,0]);
 assert.ok(report.records.find(r=>r.name==='dawn-air').center[0]<.02);
});
