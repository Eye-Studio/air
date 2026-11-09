import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive=readFileSync(new URL('../docs/evidence/local-fog-prepared-20261109/gpu.zip',import.meta.url));
assert.equal(sha(archive),'d8f0875b006045e7c03de6bc002593dd78b0e28637374c95c2dd34bce7f30984');
const files=unzipSync(archive),read=(dir,name)=>{assert.ok(files[dir+'/'+name],name);return Buffer.from(files[dir+'/'+name]);};
const json=(dir,name)=>JSON.parse(read(dir,name));

test('prepared fog archive authenticates every retained byte and exact executed shader variants',()=>{
 for(const dir of ['isolated','before','after']){
  const index=json(dir,'index.json');
  for(const [path,bytes]of Object.entries(files))if(path.startsWith(dir+'/')){
   const name=path.slice(dir.length+1);if(name==='index.json')continue;
   assert.equal(bytes.length,index.pins[name].bytes,name);assert.equal(sha(bytes),index.pins[name].sha256,name);
  }
  if(dir==='isolated')assert.equal(Object.keys(index.pins).length,Object.keys(files).filter(k=>k.startsWith('isolated/')).length-1);
 }
 for(const shadows of [false,true])for(const preparedView of [false,true])
  assert.equal(read('isolated',`shader-${shadows}-${preparedView}.wgsl`).toString(),
   createLocalFogComposeWGSL({staticSunShadows:shadows,cascadedSunShadows:shadows,preparedView}));
 assert.deepEqual(json('isolated','errors.json'),[]);
});

test('twelve actual owner images preserve HDR and metadata with active medium and shadow witnesses',()=>{
 const report=json('isolated','report.json'),fixture=json('isolated','fixture.json');
 assert.equal(report.executionPassed,true);assert.equal(report.performanceAccepted,false);assert.equal(report.ordinaryAccepted,false);
 assert.equal(fixture.cases.length,12);const input=read('isolated','input-color.bin');
 for(const c of fixture.cases){
  const before=read('isolated',`0-${c.name}-false-color.bin`),after=read('isolated',`0-${c.name}-true-color.bin`);
  assert.deepEqual(before,after,c.name);assert.equal(after.length,640*360*8);
  for(let i=6;i<after.length;i+=8)assert.equal(after.readUInt16LE(i),0xbc00,'Every pixel writes alpha witness');
 }
 assert.deepEqual(read('isolated','0-clear-true-color.bin'),input);
 assert.notDeepEqual(read('isolated','0-inside-true-color.bin'),input);
 assert.notDeepEqual(read('isolated','0-shadow-true-color.bin'),read('isolated','0-shadow-disabled-true-color.bin'));
 assert.notDeepEqual(read('isolated','0-source-true-color.bin'),read('isolated','0-inside-true-color.bin'));
});

test('compact forest profile preserves near HDR and recomputes raw timings without claiming full image closure',()=>{
 assert.deepEqual(read('before','near-after.bin'),read('after','near-after.bin'));
 for(const dir of ['before','after']){
  const report=json(dir,'report.json'),fixture=json(dir,'fixture.json');
  assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.performanceAccepted,false);assert.match(report.timestampScope,/No primary ray/);
  assert.deepEqual([fixture.W,fixture.H],[1280,720]);assert.equal(fixture.preparedView,dir==='after');
  for(const record of report.records){
   const bytes=read(dir,record.name+'-timestamps.bin');let previous=0n;
   for(const [i,pass]of record.profileTiming.passes.entries()){
    const begin=bytes.readBigUInt64LE(i*16),end=bytes.readBigUInt64LE(i*16+8);
    assert.ok(begin>=previous&&end>=begin);previous=end;assert.equal(Number(end-begin)/1e6,pass.ms);
   }
  }
  assert.equal(json(dir,'telemetry-events.json').error,null);
  assert.match(read(dir,'nvidia-smi.csv').toString(),/1665 MHz, 1665 MHz, [^,]+, P0/);
 }
 // Remaining87 local binary controls are not retained here; compact timing
 // evidence plus one near HDR pair cannot establish full-game visual/FPS parity.
 assert.equal(Object.keys(files).filter(k=>/^(before|after)\/.*-after.bin$/.test(k)).length,2);
});
