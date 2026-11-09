import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {summarizeIndirectCostPairs} from '../tools/research/indirect-cost-ablation.mjs';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
import {restorePrivateFrameSkyScene} from './helpers/frame-sky-input-revision.mjs';
import {restoreInlineSkyFrame} from './helpers/sky-frame-extraction-revision.mjs';

const directory=name=>new URL('../docs/evidence/'+name+'/',import.meta.url);
const admission=directory('admitted-sky-20261109'),cost=directory('frame-sky-cost-20261109');
const integration=directory('sky-indirect-integration-20261109');
const read=(root,name)=>readFile(new URL(name,root));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

for(const [name,root]of [['admission',admission],['producer-inclusive cost',cost],['integrated indirect controller',integration]]){
  test(name+' retains authenticated GPU sources, packets and readbacks',async()=>{
    const report=JSON.parse(await read(root,'report.json'));
    assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
    for(const [file,pin]of Object.entries(report.pins)){
      assert.match(file,/^[a-zA-Z0-9_.-]+$/);
      const bytes=await read(root,file);assert.equal(bytes.length,pin.bytes,file);assert.equal(sha(bytes),pin.sha256,file);
      if(file.startsWith('source-')){
        const path=file.slice(7).replaceAll('__','/');
        const current=await readFile(new URL('../'+path,import.meta.url));
        const normalized=bytes.toString().replaceAll('\r\n','\n');let matching=current.toString().replaceAll('\r\n','\n');
        if(path==='rhi/webgpu-frame-sky-field.mjs'&&matching!==normalized)matching=restorePrivateFrameSkyScene(matching);
        if(path==='rhi/webgpu-sky-indirect.mjs'&&matching!==normalized)
          matching=restoreInlineSkyFrame(matching,await readFile(new URL('../engine/render/sky-indirect-frame.mjs',import.meta.url)));
        assert.equal(normalized,matching,path);
      }
    }
  });
}

test('actual integrated controller matches the qualified image and retires its resources',async()=>{
  const report=JSON.parse(await read(integration,'report.json'));
  assert.equal(report.mode,'integrated');assert.equal(report.outputEqual,true);
  assert.deepEqual(await read(integration,'integrated-output.bin'),await read(cost,'admitted-field-variant.bin'));
  assert.equal(report.before.field.allocations,1);assert.equal(report.after.field.retirements,1);
  assert.equal(report.after.field.liveTickets,0);assert.equal(report.after.field.resources,0);
  assert.deepEqual(report.after.field.errors,[]);assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
});

test('all actual rejected GPU queries return canonical bytes; admitted queries use the field',async()=>{
  const report=JSON.parse(await read(admission,'report.json'));
  assert.equal(report.records.length,19);assert.equal(report.rejected.length,5);
  assert.equal(report.after.resources,0);assert.equal(report.after.liveTickets,0);
  assert.equal(report.after.allocations,3);assert.equal(report.after.retirements,3);
  assert.deepEqual(report.after.errors,[]);
  for(const record of report.records){
    const a=await read(admission,record.name+'-exact.bin'),b=await read(admission,record.name+'-guarded.bin');
    assert.equal(a.length,64*16);assert.equal(b.length,a.length);
    if(record.cached)assert.notDeepEqual(a,b);else assert.deepEqual(a,b,record.name);
    let maxRelative=0,nonzero=0;
    for(let i=0;i<a.length;i+=4){
      const exact=a.readFloatLE(i),guarded=b.readFloatLE(i);assert.ok(Number.isFinite(exact)&&Number.isFinite(guarded));
      if(i%16===12){assert.equal(exact,1);assert.equal(guarded,1);continue;}
      if(exact!==0)nonzero++;
      maxRelative=Math.max(maxRelative,Math.abs(exact-guarded)/Math.max(Math.abs(exact),1e-6));
    }
    assert.equal(nonzero,record.nonzero);assert.equal(maxRelative,record.maxRelative);
    if(record.cached)assert.ok(maxRelative<.005);
  }
  assert.ok(report.records.some(r=>r.name==='cloud-threshold'&&r.equal));
});

test('producer-inclusive GPU timestamps and indirect-only image error reproduce the report',async()=>{
  const report=JSON.parse(await read(cost,'report.json')),timestamps=await read(cost,'timestamps.bin');
  assert.equal(report.mode,'field');assert.equal(report.timedBakes,2048);assert.equal(report.dispatchesPerTimedSpan,128);
  assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
  assert.equal(timestamps.length,96*8);assert.equal(report.pairs.length,16);
  const duration=i=>{const a=timestamps.readBigUInt64LE(i*8),b=timestamps.readBigUInt64LE((i+1)*8);assert.ok(b>a);return Number(b-a)/1e6/128;};
  for(const [i,pair]of report.pairs.entries()){
    assert.equal(pair.beforeMs,duration(i*6));assert.equal(pair.variantMs,duration(i*6+2));assert.equal(pair.afterMs,duration(i*6+4));
  }
  assert.deepEqual(summarizeIndirectCostPairs(report.pairs,.05,['admitted-field']),report.summaries);
  assert.equal(report.summaries[0].stablePairs,16);assert.equal(report.summaries[0].timingAccepted,true);
  const a=await read(cost,'admitted-field-before.bin'),b=await read(cost,'admitted-field-variant.bin'),base=await read(cost,'base.bin');
  assert.deepEqual(a,await read(cost,'admitted-field-after.bin'));assert.notDeepEqual(a,b);
  let difference=0,energy=0;
  for(let pixel=0;pixel<report.width*report.height;pixel++)for(let c=0;c<3;c++){
    const i=pixel*8+c*2,x=decodeHalf(a.readUInt16LE(i)),y=decodeHalf(b.readUInt16LE(i)),z=decodeHalf(base.readUInt16LE(i));
    assert.ok([x,y,z].every(Number.isFinite));difference+=Math.abs(x-y);energy+=Math.abs(x-z);
  }
  assert.ok(energy>0);assert.equal(difference/energy,report.indirectRelativeL1);assert.ok(difference/energy<.01);
});
