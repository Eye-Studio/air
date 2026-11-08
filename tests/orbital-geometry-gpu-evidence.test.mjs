import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const root=new URL('../docs/evidence/orbital-geometry-absence-20261108/',import.meta.url);
const sha=b=>createHash('sha256').update(b).digest('hex');
const reportBytes=await readFile(new URL('report.json',root));
assert.equal(sha(reportBytes),'6a5840f8fd6b4706b278c691564d6d71a7dec95ed5aa2bc7a92d21f4e4bd0551');
const report=JSON.parse(reportBytes);

test('actual canonical orbital topology GPU receipt authenticates inputs, modules and outputs',async()=>{
 assert.equal(report.executionPassed,true);assert.equal(report.dispatches,6);
 assert.equal(report.resourcesAfterDispose,0);assert.deepEqual(report.errors,[]);
 assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
 for(const [name,pin]of Object.entries(report.pins)){
  assert.match(name,/^[a-zA-Z0-9_.-]+$/);
  const bytes=await readFile(new URL(name,root));
  assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
 }
 for(const variant of ['orbital','absent']){
  assert.deepEqual(report.diagnostics[variant],[]);
  const raw=await readFile(new URL(variant+'-results.bin',root));
  assert.equal(raw.length,96);
  const rows=Array.from({length:3},(_,i)=>Array.from({length:8},(_,c)=>raw.readFloatLE(i*32+c*4)));
  // JSON cannot retain the sign of zero; the raw bit pattern is pinned above.
  assert.deepEqual(JSON.parse(JSON.stringify(rows)),report.outputs[variant]);
 }
 assert.ok(report.outputs.orbital[0][3]>0);assert.equal(report.outputs.absent[0][3],-1);
 assert.deepEqual(report.outputs.orbital[1],report.outputs.absent[1]);
 assert.equal(report.outputs.absent[1][3],100);assert.equal(report.outputs.absent[1][6],1);
 assert.equal(report.outputs.absent[2][3],995);assert.equal(report.outputs.absent[2][4],0);
});

test('retained canonical trace variants regenerate from current shared factories',async()=>{
 const {manifest,ray}=await loadRayTransport('glass');
 for(const [label,orbitalGeometry]of [['orbital',true],['absent',false]]){
  const code=manifest.buildRayPassWGSL(ray,'trace',{...report.params,orbitalGeometry});
  assert.equal(code,await readFile(new URL(label+'-canonical-trace.wgsl',root),'utf8'));
 }
});
