import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {summarizeIndirectCostPairs} from '../tools/research/indirect-cost-ablation.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const directory=unstable=>new URL('../docs/evidence/point-sky-reuse'+(unstable?'-unstable':'')+'-20261109/',import.meta.url);
for(const unstable of [true,false])test('actual geometry reuse '+(unstable?'unstable':'warmed')+' run authenticates resources, images and timing scope',async()=>{
  const root=directory(unstable),read=file=>readFile(new URL(file,root));
  const report=JSON.parse(await read('report.json')),receipt=JSON.parse(await read('process-receipt.json'));
  assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);assert.equal(report.fullSceneAccepted,false);
  assert.equal(receipt.exitCode,0);assert.equal(receipt.processAccepted,true);assert.equal(receipt.componentTimingAccepted,!unstable);
  for(const [file,pin]of Object.entries(report.pins)){
    assert.match(file,/^[a-zA-Z0-9_.-]+$/);const bytes=await read(file);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256,file);
    if(file.startsWith('source-')&&(!unstable||!file.startsWith('source-tools__'))){
      const path=file.slice(7).replaceAll('__','/'),current=await readFile(new URL('../'+path,import.meta.url));
      assert.equal(bytes.toString().replaceAll('\r\n','\n'),current.toString().replaceAll('\r\n','\n'),path);
    }
  }
  assert.equal(report.records.length,unstable?21:23);assert.equal(report.pairs.length,16);
  for(const record of report.records){
    const image=await read(record.name+'-images.bin'),times=await read(record.name+'-timestamps.bin');
    assert.equal(image.length,3*2048*16);assert.equal(times.length,48);
    assert.deepEqual(image.subarray(0,2048*16),image.subarray(2048*16,2*2048*16),record.name);
    assert.deepEqual(image.subarray(0,2048*16),image.subarray(2*2048*16),record.name);
    for(let i=0;i<image.length;i+=4)assert.ok(Number.isFinite(image.readFloatLE(i)));
    for(const [i,key]of ['beforeMs','variantMs','afterMs'].entries()){
      const a=times.readBigUInt64LE(i*16),b=times.readBigUInt64LE(i*16+8);assert.ok(b>a);assert.equal(record[key],Number(b-a)/1e6);
    }
    assert.deepEqual(record.reused,[false,!['camera-height','config-origin','terrain-epoch','relief-buffer','origin-f64'].includes(record.name),false]);
  }
  assert.deepEqual(summarizeIndirectCostPairs(report.pairs,.05,['geometry-reuse']),report.summaries);
  assert.equal(report.summaries[0].timingAccepted,!unstable);
  if(!unstable){
    assert.equal(report.warmExecutions,64);assert.equal(report.summaries[0].stablePairs,14);
    assert.ok(report.summaries[0].referenceTrend<.05);assert.ok(report.summaries[0].medianRatio<.1);
    assert.equal(report.intensityScaleAccepted,true);
    const a=await read('intensity-base-images.bin'),b=await read('intensity-double-images.bin');
    for(let i=0;i<a.length;i+=4)if(i%16!==12)assert.equal(b.readFloatLE(i),a.readFloatLE(i)*2);
    const base=await read('intensity-base-frame.bin'),prior=await readFile(new URL('../docs/evidence/point-sky-query-20261109/frame.bin',import.meta.url));
    assert.deepEqual(base,prior);assert.deepEqual(await read('config.bin'),await readFile(new URL('../docs/evidence/point-sky-query-20261109/config.bin',import.meta.url)));
    assert.notDeepEqual(await read('sun-0-images.bin'),await read('sun-1-images.bin'));
  }
  for(const status of Object.values(report.afterDispose)){
    assert.equal(status.closed,true);assert.equal(status.geometryEntries,0);assert.equal(status.frameSlots,0);
    assert.equal(status.pendingEncoders,0);assert.equal(status.liveTickets,0);assert.deepEqual(status.errors,[]);
  }
});
