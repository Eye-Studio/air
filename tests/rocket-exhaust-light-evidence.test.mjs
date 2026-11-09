import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
const archive=readFileSync(new URL('../docs/evidence/rocket-exhaust-lighting-20261110/gpu.zip',import.meta.url));
assert.equal(createHash('sha256').update(archive).digest('hex'),'7c4721e0d6766c82b49b7fc151498b084552334e638eb8e8f37a44c8d0a598f0');
const files=unzipSync(archive),read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
test('real finite-exhaust GPU archive retains nonzero pad light and exact cutoff',()=>{
 const on=read('ground-on.bin'),off=read('ground-off.bin'),report=JSON.parse(read('report.json'));
 assert.equal(on.length,128*128*16);assert.equal(off.length,on.length);
 let lit=0,max=0;
 for(let i=0;i<on.length;i+=16){for(let k=0;k<3;k++){
  const value=on.readFloatLE(i+k*4);assert.ok(Number.isFinite(value)&&value>=0);assert.equal(off.readFloatLE(i+k*4),0);
 }if(on.readFloatLE(i)>.001)lit++;max=Math.max(max,on.readFloatLE(i));assert.equal(on.readFloatLE(i+12),1);}
 assert.equal(lit,904);assert.equal(report.litPixels,lit);assert.equal(report.maxRed,max);
 assert.ok(report.maxError<1e-5);assert.deepEqual(report.errors,[]);
 assert.equal(read('emitters.bin').length,5*48);assert.match(read('executed.wgsl').toString(),/fn lineLightIrradiance/);
 assert.match(report.scope,/no game\/shadow\/FPS acceptance/);
});
