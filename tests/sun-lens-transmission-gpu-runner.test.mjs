import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {createFixture,createProOutputCompileFixture,validateCaptures,SIZE,PLANES,OUTPUT_BYTES,run} from '../tools/sun-lens-transmission-gpu.mjs';

const fixture=await createFixture();
// Synthetic CPU arrays test the runner's gates, not WGSL/GPU execution.
function captures(){
 return fixture.cases.map(c=>{
  const canonical=Buffer.alloc(OUTPUT_BYTES),modified=Buffer.alloc(OUTPUT_BYTES);
  for(let plane=0;plane<PLANES;plane++)for(let p=0;p<SIZE*SIZE;p++){
   const offset=(plane*SIZE*SIZE+p)*16;
   for(let ch=0;ch<3;ch++){
    const base=p>=SIZE*(SIZE-1)?0:(.1+plane*.03+ch*.02+(p%17)*.001);
    canonical.writeFloatLE(base*(plane===2?1:c.visibility),offset+ch*4);
    modified.writeFloatLE(base*(plane===2?1:c.visibility*c.packet[ch]),offset+ch*4);
   }
   canonical.writeFloatLE(1,offset+12);modified.writeFloatLE(1,offset+12);
  }
  return {canonical,modified};
 });
}

test('fixture retains actual factory lensFlare, selects away unused glow and specializes only Sun sites',()=>{
 assert.equal(fixture.cases.length,6);assert.equal(SIZE,64);assert.equal(PLANES,3);
 assert.equal(OUTPUT_BYTES,196608);
 assert.match(fixture.original,/fn emissiveMinPixelGlow/);
 for(const code of [fixture.canonical,fixture.modified]){
  assert.doesNotMatch(code,/emissiveMinPixelGlow|\bspheres\b|\bHit\b|sphereCount|rayScene/);
  assert.match(code,/fn lensFlare\(/);assert.match(code,/fn main\(/);
  assert.match(code,/sunVisibilityFromCamera\(sunDir\) \* sunVisibilityFromScene\(sunDir\)/);
 }
 assert.ok(fixture.canonical.includes(fixture.selected));
 assert.equal((fixture.modified.match(/sunLensTransmission\.xyz/g)||[]).length,2);
 const headlamp=source=>source.slice(source.indexOf('  if (uPlayerLensIntensity()'),source.indexOf('\n  return col;'));
 assert.equal(headlamp(fixture.canonical),headlamp(fixture.modified));
 assert.match(fixture.metadata.scope,/Synthetic scene/);
 assert.match(fixture.metadata.scope,/NOT full browser/);
});

test('six authored packets include spectral/zero/partial and independently checked canonical fog',()=>{
 assert.deepEqual(fixture.cases.map(c=>Array.from(c.packet.slice(0,3))),[
  [1,1,1],[.25,.5,.75],[0,0,0],[1,1,1],[.25,.5,.75],
  Array(3).fill(Math.fround(fixture.metadata.fog.independentTransmission)),
 ]);
 assert.deepEqual(fixture.cases.map(c=>c.visibility),[1,1,1,.25,.25,1]);
 assert.ok(fixture.metadata.fog.transmission>0&&fixture.metadata.fog.transmission<1);
 assert.ok(Math.abs(fixture.metadata.fog.transmission-fixture.metadata.fog.independentTransmission)<1e-12);
 assert.equal(fixture.metadata.fog.outside.transmission,1);
 assert.deepEqual(fixture.metadata.fog.cpuControls,{atmosphereOff:[1,1,1,0],sunOff:[0,0,0,0],noFog:[1,1,1,0],outside:[1,1,1,0]});
 for(const c of fixture.cases){assert.equal(c.frame.byteLength,96);assert.equal(c.packet.byteLength,16);}
});

test('offline oracle reads every RGB/completion word, compares ratios and records positive witnesses',()=>{
 const records=validateCaptures(fixture.cases,captures());
 assert.equal(records.length,6);
 for(const record of records){
  assert.ok(record.energy.every(e=>e>1));assert.equal(record.outsideChannelChecks,576);
  assert.ok(record.maxError<1e-6);
 }
 assert.deepEqual(records[2].candidateEnergy.slice(0,2),[0,0]);
 assert.ok(records[2].candidateEnergy[2]>1);
});

test('identity must be byte-exact, including a nonzero last interior pixel',()=>{
 for(const index of [0,3]){
  const values=captures(),offset=((SIZE*(SIZE-1)-1)*16);
  const bits=values[index].modified.readUInt32LE(offset);
  values[index].modified.writeUInt32LE(bits+1,offset);
  assert.throws(()=>validateCaptures(fixture.cases,values),/Identity/);
 }
});

test('poison, truncated, negative, all-black and forged completion outputs fail closed',()=>{
 for(const mutate of [
  v=>v[1].modified.writeUInt32LE(0x7fc0a111,OUTPUT_BYTES-8),
  v=>v[1].canonical.writeFloatLE(Infinity,16),
  v=>v[2].modified.writeFloatLE(-1,0),
  v=>v[4].modified.writeFloatLE(0,OUTPUT_BYTES-4),
  v=>{v[1].canonical=v[1].canonical.subarray(0,-16);},
  v=>{for(const pair of v)for(const data of Object.values(pair))for(let i=0;i<data.length;i+=16){data.fill(0,i,i+12);}},
 ]){
  const values=captures();mutate(values);assert.throws(()=>validateCaptures(fixture.cases,values));
 }
});

test('wrong spectral, visibility, solar-zero, headlamp and outside-ray controls are detected',()=>{
 for(const mutate of [
  v=>v[1].modified.writeFloatLE(v[1].canonical.readFloatLE(0),0),
  v=>v[4].canonical.writeFloatLE(v[0].canonical.readFloatLE(0),0),
  v=>v[2].modified.writeFloatLE(.1,0),
  v=>v[5].modified.writeFloatLE(.1,2*SIZE*SIZE*16),
  v=>v[5].modified.writeFloatLE(.00001,(SIZE*SIZE-1)*16),
  v=>v[5].modified.writeFloatLE(.01,100*16),
 ]){
  const values=captures();mutate(values);assert.throws(()=>validateCaptures(fixture.cases,values));
 }
 assert.throws(()=>validateCaptures(fixture.cases,captures().slice(1)));
 const wrongPacket=fixture.cases.map(c=>({...c,packet:c.packet.slice()}));wrongPacket[1].packet[0]=1;
 assert.throws(()=>validateCaptures(wrongPacket,captures()),/Packet/);
 const wrongFog=fixture.cases.map(c=>({...c}));wrongFog[5].independentTransmission=NaN;
 assert.throws(()=>validateCaptures(wrongFog,captures()));
});

test('runner owns Dawn lifetime, poison/readback, immutable artifacts and post-cleanup report gates',async()=>{
 const source=await readFile(new URL('../tools/sun-lens-transmission-gpu.mjs',import.meta.url),'utf8');
 for(const required of ['withDawnRuntime','0x7fc0a111','getMappedRange().slice(0)',"flag:'wx'",
  'createHash(\'sha256\')','device.popErrorScope()','resource.destroy()','device.destroy()',
  "device.removeEventListener('uncapturederror',listener)",'120000','2000',"save('report.json',report)"])
  assert.ok(source.includes(required),required);
 assert.ok(source.indexOf('assert.deepEqual(errors,[])')>source.indexOf("device.removeEventListener('uncapturederror',listener)"));
 assert.ok(source.indexOf("save('report.json',report)")>source.indexOf('cleanup.every(c=>c.ok)'));
 assert.match(source,/qualityAccepted:false,performanceAccepted:false,ordinaryAccepted:false/);
 await assert.rejects(run([]),/Expected module/);
 await assert.rejects(run(['relative.mjs','relative-output']),/Absolute Dawn module/);
});

test('optional actual Pro output uses production scene/finish contracts and optical group2 without dispatch',async()=>{
 const pro=await createProOutputCompileFixture();
 assert.equal(pro.request.entryPoint,'outputMain');assert.equal(pro.request.dispatch,false);
 assert.deepEqual(pro.request.params,{maxSpheres:32,worldGeometry:true,primaryWater:false,cloudTransport:false});
 assert.equal(pro.request.bindGroups.length,3);
 assert.deepEqual(pro.request.bindGroups[0].entries,pro.contracts.sceneLayout);
 assert.deepEqual(pro.request.bindGroups[1].entries,pro.contracts.layouts.finish);
 assert.deepEqual(pro.request.bindGroups[2],{entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:16}}]});
 assert.match(pro.original,/fn outputMain/);assert.doesNotMatch(pro.original,/sunLensTransmission/);
 assert.match(pro.code,/@group\(2\) @binding\(0\) var<uniform> sunLensTransmission/);
 assert.match(pro.layoutSource,/function getProResourceContracts/);
});

test('parent kills a stuck child on a bounded deadline and never claims cleanup',async()=>{
 const root=await mkdtemp(join(tmpdir(),'air-sun-lens-parent-'));
 try{
  const output=join(root,'timeout'),child=new EventEmitter();let kills=0;
  child.kill=signal=>{assert.equal(signal,'SIGKILL');kills++;return true;};
  await assert.rejects(run([join(root,'dawn.mjs'),output],{timeoutMs:15,spawnImpl:(exe,args,options)=>{
   assert.equal(exe,process.execPath);assert.equal(args[1],'--gpu-child');assert.equal(options.windowsHide,true);return child;
  }}),/GPU child failed/);
  const report=JSON.parse(await readFile(join(output,'parent-report.json'),'utf8'));
  assert.equal(kills,1);assert.equal(report.timedOut,true);assert.equal(report.passed,false);
  assert.equal(report.terminationRequested,true);assert.equal(report.cleanupVerifiedByParent,false);
  const success=join(root,'success');
  await run([join(root,'dawn.mjs'),success],{timeoutMs:1000,spawnImpl:()=>{
   const completed=new EventEmitter();queueMicrotask(()=>completed.emit('close',0,null));return completed;
  }});
  const passed=JSON.parse(await readFile(join(success,'parent-report.json'),'utf8'));
  assert.equal(passed.passed,true);assert.equal(passed.timedOut,false);assert.equal(passed.cleanupVerifiedByParent,false);
 }finally{await rm(root,{recursive:true,force:true});}
});
