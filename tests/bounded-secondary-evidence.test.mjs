import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createBoundedSecondaryTerrainWGSL} from '../tools/research/bounded-secondary-terrain.mjs';

const root=new URL('../docs/evidence/bounded-secondary-rejected-20261109/',import.meta.url);
const read=name=>readFile(new URL(name,root)),sha=b=>createHash('sha256').update(b).digest('hex');
const raw=await read('report.json'),report=JSON.parse(raw);
assert.equal(sha(raw),'068d1d9914fd7c638e9a4ef07aaccf3a1fd10a8cd88c0fdf5733155658662fba');
const capabilities={worldGeometry:true,primaryWater:false,orbitalGeometry:false,globalRelief:false};

test('historical time-tick rejected candidate pins canonical and bounded modules; not serial GPU requalification',async()=>{
 assert.equal(report.executionPassed,true);assert.equal(report.variant,'bounded');assert.deepEqual(report.errors,[]);
 assert.equal(report.performanceAccepted,false);assert.equal(report.qualityAccepted,false);
 for(const [name,pin]of Object.entries(report.pins)){
  assert.match(name,/^[a-zA-Z0-9_.-]+$/);const data=await read(name);
  assert.equal(data.length,pin.bytes,name);assert.equal(sha(data),pin.sha256,name);
 }
 const h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
 const canonical=selector.selectStageModuleSource(h.manifest.buildRayPassWGSL(h.ray,'indirect',{...report.params,renderSampleTick:false}),'indirectMain');
 assert.equal((await read('indirect.wgsl')).toString(),canonical);
 const options={capabilities,functionRange:selector.functionRange,selectStageModuleSource:selector.selectStageModuleSource};
 assert.equal((await read('bounded.wgsl')).toString(),createBoundedSecondaryTerrainWGSL({canonical,...options}));
 const probe=h.manifest.buildRayPassWGSL(h.ray,'indirect',{...report.params,pruneStageFunctions:false,renderSampleTick:false})+'\n'+(await read('comparison-probe.wgsl')).toString();
 assert.equal((await read('comparison.wgsl')).toString(),createBoundedSecondaryTerrainWGSL({canonical:probe,...options,entryPoint:'compareSecondaryMain'}));
});

test('nonvacuous GPU query covers every Hit field without changing primary bodyDistance functions',async()=>{
 const counts=await read('comparison-counts.bin');assert.equal(counts.length,16);
 assert.equal(counts.readUInt32LE(0),49152);assert.equal(counts.readUInt32LE(4),0);
 assert.equal(counts.readUInt32LE(8),0xffffffff);assert.equal(counts.readUInt32LE(12),16853);
 assert.deepEqual([...Array(4)].map((_,i)=>counts.readUInt32LE(i*4)),Object.values(report.secondaryComparison));
 const probe=(await read('comparison-probe.wgsl')).toString();
 for(const field of ['t','normal','color','reflectivity','roughness','emission','isGravityBody','isCharacter','isRing','isWater','uv','sphereId'])
  assert.ok(probe.includes('a.'+field)&&probe.includes('b.'+field),field);
 assert.match(probe,/bitcast<vec4u>/);assert.match(probe,/atomicAdd\(&secondaryComparison\[0\],1u\)/);
 const h=await loadRayTransport('glass'),fn=h.window.EngineWgslModuleSelector.functionRange;
 const code=(await read('comparison.wgsl')).toString(),baseline=(await read('indirect.wgsl')).toString();
 for(const name of ['intersectGravityBodyHit','traceOpaqueSceneResult','traceSceneResult'])
  assert.equal(fn(code,name).text,fn(baseline,name).text,name);
 for(const name of ['hit.bin','direct.bin'])assert.deepEqual(await read(name),await readFile(new URL('../docs/evidence/earth-indirect-image-20261109/'+name,import.meta.url)));
});

test('sixteen complete A/B/A HDR images and means remain byte-identical',async()=>{
 for(let tick=0;tick<16;tick++){
  const a=await read(`indirect-${tick}.bin`);assert.equal(a.length,128*96*8);
  assert.deepEqual(await read(`bounded-${tick}.bin`),a);assert.deepEqual(await read(`returnReference-${tick}.bin`),a);
 }
 for(const extension of ['png','-mean-f64.bin']){
  const name=extension==='png'?'.png':extension;
  assert.deepEqual(await read('bounded'+name),await read('indirect'+name));
  assert.deepEqual(await read('returnReference'+name),await read('indirect'+name));
 }
 assert.equal(report.relativeL1,0);
});

test('paired raw timing rejects the candidate instead of promoting an unmeasured optimization',async()=>{
 const bytes=await read('timestamps.bin');assert.equal(bytes.length,800);
 const ms=index=>Number(bytes.readBigUInt64LE((index+1)*8)-bytes.readBigUInt64LE(index*8))/1e6;
 const ratios=[],rejected=[];
 for(let tick=0;tick<16;tick++){
  const entries=report.order.filter(row=>row.tick===tick);
  assert.deepEqual(entries.map(row=>row.role),['indirect','bounded','returnReference']);
  const [a,b,r]=entries.map(row=>ms(row.queryStart));assert.ok(Math.min(a,b,r)>0);
  const drift=Math.abs(a-r)/Math.max(a,r);
  if(drift<=.05)ratios.push(b/((a+r)/2));else rejected.push(tick);
 }
 assert.equal(ratios.length,14);assert.deepEqual(rejected,[7,9]);assert.ok(ratios.every(value=>value>=1));
 assert.ok(report.compileTimes.bounded>report.compileTimes.indirect);
 assert.equal(report.performanceAccepted,false);
});
