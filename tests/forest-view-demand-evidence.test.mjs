import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeForestPassTimings} from '../tools/forest-cascade-gpu.mjs';
const zip=readFileSync(new URL('../docs/evidence/forest-view-demand-20261109/gpu.zip',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(zip),'bddc9a479a93685b1c41d5c69fa1357a49e93841ca8dab8f918f990f081b0f4c');
const files=unzipSync(zip),read=(dir,name)=>{const b=files[dir+'/'+name];assert.ok(b,name);return Buffer.from(b);};

test('actual presenter/output omission preserves final HDR/focus and visible actor read inputs',()=>{
 const dir='presenter-view-demand-actual-20261109',report=JSON.parse(read(dir,'report.json'));
 for(const[name,pin]of Object.entries(JSON.parse(read(dir,'index.json')).pins)){
  const b=read(dir,name);assert.equal(b.length,pin.bytes,name);assert.equal(sha(b),pin.sha256,name);
 }
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
 assert.equal(report.records.length,10);
 const hdr=read(dir,'visible-after-final-color.bin');let opticalHighlights=0;
 for(let i=0;i<hdr.length;i+=8)for(let c=0;c<3;c++){
  const h=hdr.readUInt16LE(i+c*2);assert.ok(h<0x7c00);if(h>0x4000)opticalHighlights++;
 }
 assert.ok(opticalHighlights>4,'HDR lens effects must be active, not a blank/pass-through output');
 for(const name of ['culled','visible','shadow-only','stereo','compare']){
  const records=report.records.filter(r=>r.name===name),expected=name==='culled'?[2,1]:['stereo','compare'].includes(name)?[4,3]:[2,2];
  assert.deepEqual(records.map(r=>r.dispatches),expected);
  const names=Object.keys(files).filter(p=>p.startsWith(dir+'/'+name+'-before-')&&p.endsWith('.bin')&&!p.includes('-frame-'));
  assert.ok(names.length>=2);for(const key of names){const suffix=key.slice((dir+'/'+name+'-before-').length);
   assert.deepEqual(read(dir,name+'-before-'+suffix),read(dir,name+'-after-'+suffix));}
 }
});

test('compact720p component profile recomputes all raw pass timings without claiming full image closure',()=>{
 const dir='profile',report=JSON.parse(read(dir,'report.json')),index=JSON.parse(read(dir,'index.json'));
 // The compact profile retains timestamps/source/report only, not its large
 // image payloads. It is NOT an independent visual requalification archive.
 for(const [path,bytes]of Object.entries(files))if(path.startsWith(dir+'/')){
  const name=path.slice(dir.length+1);if(name==='index.json')continue;
  const pin=index.pins[name];assert.ok(pin,name);assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
 }
 const fixture=JSON.parse(read(dir,'fixture.json'));assert.deepEqual([fixture.W,fixture.H],[1280,720]);
 assert.equal(report.mapMeasurementRepetitions,1);assert.equal(report.performanceAccepted,false);assert.equal(report.ordinaryAccepted,false);
 assert.match(report.timestampScope,/No primary ray/);assert.deepEqual(report.errors,[]);
 for(const record of report.records){
  const labels=record.profileTiming.passes.map(p=>p.label);
  assert.deepEqual(decodeForestPassTimings(read(dir,record.name+'-timestamps.bin'),labels),record.profileTiming);
 }
 assert.match(read(dir,'nvidia-smi.csv').toString(),/1665 MHz, 1665 MHz, [^,]+, P0/);
 const events=JSON.parse(read(dir,'telemetry-events.json'));assert.equal(events.error,null);assert.equal(events.events.length,2);
 assert.ok(events.events[1].time>events.events[0].time);
});
