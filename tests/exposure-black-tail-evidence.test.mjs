import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeExposureMeter,createExposureMeterWGSL} from '../shaders/webgpu/exposure-meter.mjs';
const zip=readFileSync(new URL('../docs/evidence/exposure-black-tail-20261110/gpu.zip',import.meta.url));
assert.equal(zip.length,4435);assert.equal(createHash('sha256').update(zip).digest('hex'),'e04803ebf5e25084bcfe9b972141c2ec8d852ce48e9d1cae458e2564e1ad09ae');
const files=unzipSync(zip),read=name=>{const b=files['exposure-black-tail-gpu-20261110/'+name];assert.ok(b,name);return Buffer.from(b);};
test('actual32B GPU reductions stop black-background gain while retaining uniformly dark signals',()=>{
 const report=JSON.parse(read('report.json'));assert.deepEqual(report.errors,[]);assert.equal(report.records.length,10);
 for(const policy of ['legacy','protected']){
  assert.equal(read(policy+'.wgsl').toString(),createExposureMeterWGSL({rejectBlackTail:policy==='protected'}));
  for(const name of ['half-black','mostly-black','night-uniform','all-black','lit-uniform']){
   const bytes=read(policy+'-'+name+'.bin');assert.equal(bytes.length,32);
   const value=decodeExposureMeter(new Float32Array(bytes.buffer,bytes.byteOffset,8));
   const record=report.records.find(r=>r.name===name&&r.policy===policy);assert.ok(record);
   if(value)assert.deepEqual(value,{luminance:record.luminance,samples:record.samples});
   else {assert.equal(policy,'protected');assert.equal(name,'all-black');}
  }
 }
 const get=(policy,name)=>report.records.find(r=>r.name===name&&r.policy===policy).luminance;
 assert.ok(get('legacy','half-black')<.006);assert.ok(get('protected','half-black')>.29);
 assert.equal(get('legacy','night-uniform'),get('protected','night-uniform'));
 const oldExposure=.24/get('legacy','half-black'),newExposure=.24/get('protected','half-black');
 assert.ok(oldExposure>40&&newExposure<1);
});
