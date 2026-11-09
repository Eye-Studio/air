import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {decodeHalf} from '../tools/helpers/half-float.mjs';
const base=new URL('../docs/evidence/forest-shadow-selected-20261109/',import.meta.url);
const read=(kind,name)=>readFileSync(new URL(kind+'/'+name,base));
for(const kind of ['shadow','atmosphere'])test(`selected ${kind} actual GPU artifacts and source bytes authenticate`,()=>{
 const r=JSON.parse(read(kind,'report.json'));
 for(const [name,p] of Object.entries(r.pins)){const bytes=read(kind,name);assert.equal(bytes.length,p.bytes,name);assert.equal(createHash('sha256').update(bytes).digest('hex'),p.sha256,name);}
 assert.deepEqual(JSON.parse(read(kind,'errors.json')),{errors:[],failure:null,cleanup:[]});
 assert.equal(r.executionPassed,true);assert.equal(r.ordinaryAccepted,false);assert.equal(r.performanceAccepted,false);assert.deepEqual(r.errors,[]);
});
test('selected tree omission and Sun-off controls preserve unoccluded/ambient radiance',()=>{
 const r=JSON.parse(read('shadow','report.json')),full=read('shadow','full.bin'),omitted=read('shadow','omitted.bin'),disabled=read('shadow','disabled.bin');
 assert.equal(full.length,16384*4);let dark=0,lit=0;
 for(let i=0;i<16384;i++){const v=full.readFloatLE(i*4);assert.ok(Number.isFinite(v)&&v>=0&&v<=1.00001);if(v<.1)dark++;if(v>.99)lit++;assert.ok(Math.abs(omitted.readFloatLE(i*4)-1)<=2e-7);assert.equal(disabled.readFloatLE(i*4),1);}
 assert.equal(dark,r.blocked);assert.equal(lit,r.lit);assert.ok(dark>100&&lit>100);
 assert.deepEqual(read('shadow','night-shadowed-before.bin'),read('shadow','night-unshadowed-before.bin'));
 assert.deepEqual(read('shadow','night-shadowed-after.bin'),read('shadow','night-unshadowed-after.bin'));
 assert.deepEqual(read('shadow','fog-only-before.bin'),read('shadow','unshadowed-before.bin'));
 const on=read('shadow','fog-only-after.bin'),off=read('shadow','unshadowed-after.bin');let changed=0;
 for(let i=0;i<16384;i++)for(let c=0;c<3;c++){const a=decodeHalf(on.readUInt16LE(i*8+c*2)),b=decodeHalf(off.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(a)&&Number.isFinite(b)&&a<=b+.00001);if(b>a)changed++;}
 assert.equal(changed,r.fogChanges);assert.ok(changed>100);assert.equal(r.mismatches,0);assert.equal(r.cpuWitnesses,66);
});
test('selected atmosphere handles late surfaces only, preserving other-eye/workgroup padding and metadata',()=>{
 const r=JSON.parse(read('atmosphere','report.json')),on=read('atmosphere','enabled.bin'),off=read('atmosphere','disabled.bin');
 assert.equal(on.length,r.width*r.height*8);assert.equal(off.length,on.length);let late=0,untouched=0,changed=0;
 for(let y=0;y<r.height;y++)for(let x=0;x<r.width;x++){
  const i=y*r.width+x,active=x>=r.eyeOffset&&x<r.eyeOffset+r.viewWidth&&y<r.viewHeight&&i%2===0;
  if(!active){for(let c=0;c<4;c++){assert.equal(on.readUInt16LE(i*8+c*2),0x7e00);assert.equal(off.readUInt16LE(i*8+c*2),0x7e00);}untouched++;}
  else{late++;for(let c=0;c<3;c++)assert.ok(Number.isFinite(decodeHalf(on.readUInt16LE(i*8+c*2))));assert.equal(on.readUInt16LE(i*8+6),off.readUInt16LE(i*8+6));if(!on.subarray(i*8,i*8+6).equals(off.subarray(i*8,i*8+6)))changed++;}
 }
 assert.equal(late,217);assert.equal(untouched,807);assert.equal(changed,217);assert.equal(r.late,late);assert.equal(r.untouched,untouched);assert.equal(r.changed,changed);
});
