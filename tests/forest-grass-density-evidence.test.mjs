import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeForestPassTimings} from '../tools/forest-cascade-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=readFileSync(new URL('../docs/evidence/forest-grass-density-20261110/gpu.zip',import.meta.url));
assert.equal(sha(archive),'00c3406ef8614051a60b27cad732016a81c12a937c4a4c36d871e56074ee5f7b');
const files=unzipSync(archive),read=(dir,name)=>{assert.ok(files[dir+'/'+name],name);return Buffer.from(files[dir+'/'+name]);},json=(dir,name)=>JSON.parse(read(dir,name));
test('dense-cover archive authenticates raw near images and actual complete pass timings',()=>{
 for(const dir of ['before','after']){
  const index=json(dir,'index.json');for(const [path,bytes]of Object.entries(files))if(path.startsWith(dir+'/')){
   const name=path.slice(dir.length+1);if(name==='index.json')continue;
   assert.equal(bytes.length,index.pins[name].bytes,name);assert.equal(sha(bytes),index.pins[name].sha256,name);
  }
  const fixture=json(dir,'fixture.json'),report=json(dir,'report.json');
  assert.deepEqual([fixture.W,fixture.H],[1280,720]);assert.equal(fixture.preparedView,true);assert.equal(fixture.grassProfile,dir==='after'?'dense':'standard');
  assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
  for(const record of report.records)assert.deepEqual(decodeForestPassTimings(read(dir,record.name+'-timestamps.bin'),record.profileTiming.passes.map(p=>p.label)),record.profileTiming);
 }
 assert.deepEqual(read('before','source-shaders__webgpu__forest-grass.mjs'),read('after','source-shaders__webgpu__forest-grass.mjs'),'No new shader variant for density');
});
test('dense cover fills previously bare pixels with actual nearer geometry, not a floor texture',()=>{
 const a=read('before','near-hit.bin'),b=read('after','near-hit.bin');assert.equal(a.length,1280*720*16);assert.equal(b.length,a.length);
 let changed=0,closer=0,farther=0;
 for(let i=12;i<a.length;i+=16){const x=a.readFloatLE(i),y=b.readFloatLE(i);assert.ok(Number.isFinite(x)&&Number.isFinite(y));
  if(x>0&&y>0&&Math.abs(x-y)>.0001)changed++;if(x>0&&y>0&&x-y>.005)closer++;if(x>0&&y>0&&y-x>.005)farther++;
 }
 assert.equal(changed,290303);assert.equal(closer,288314);assert.equal(farther,0);
 const before=json('before','report.json').records.find(r=>r.name==='near'),after=json('after','report.json').records.find(r=>r.name==='near');
 assert.equal(before.grassInstances,10630);assert.equal(after.grassInstances,31896);assert.ok(after.grassInstances<=32768);
 assert.notDeepEqual(read('before','near-before.bin'),read('after','near-before.bin'));
 // Compact archive does not retain every full-frame control; do not promote
 // this geometry/isolated timing check into whole-game FPS or native parity.
 assert.equal(Object.keys(files).filter(k=>k.endsWith('near-hit.bin')).length,2);
});
