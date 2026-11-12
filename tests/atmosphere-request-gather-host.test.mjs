import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createAtmosphereBudgetHDR,readAtmosphereQaBuffer} from '../tools/helpers/atmosphere-budget-hdr.mjs';

test('QA readback always unmaps after successful mapping, including copy failure', async()=>{
  let unmaps=0;
  const buffer={async mapAsync(){},getMappedRange(){return new Uint32Array([257,240]).buffer;},unmap(){unmaps++;}};
  assert.equal((await readAtmosphereQaBuffer(buffer,1)).readUInt32LE(0),257);
  assert.equal(unmaps,1);
  buffer.getMappedRange=()=>{throw Error('copy failed');};
  await assert.rejects(readAtmosphereQaBuffer(buffer,1),/copy failed/);
  assert.equal(unmaps,2);
  buffer.mapAsync=async()=>{throw Error('map failed');};
  await assert.rejects(readAtmosphereQaBuffer(buffer,1),/map failed/);
  assert.equal(unmaps,2);
});

test('gather excludes timing, quadrature and sampled record modes', () => {
  const save=()=>{};
  for(const options of [{gatherRequests:true},
    {boundedCooperative:true},
    {boundedCooperative:true,attributeQueries:true,gatherRequests:true},
    {queryCapacity:65536},
    {queryCapacity:32768},
    {fixedSlots:true},
    {tiledGather:true},
    {gatherRequests:true,attributeQueries:true,attributeSamples:true},
    {gatherRequests:true,attributeQueries:true,pairedTiming:true},
    {gatherRequests:true,attributeQueries:true,reuseQuadrature:true}])
    assert.throws(()=>createAtmosphereBudgetHDR({save,...options}));
  assert.ok(createAtmosphereBudgetHDR({save,gatherRequests:true,attributeQueries:true}));
});

test('fixed-slot QA isolates gather output and verifies all query attempts/reuse',()=>{
  const source=readFileSync(new URL('../tools/helpers/atmosphere-budget-hdr.mjs',import.meta.url),'utf8');
  for(const anchor of ['qa-atmosphere-gather-throwaway','resource:views.fxTempView',
    'assert.equal(tileAttempts,count)', 'stats>>>16', 'stats&65535',
    "assert.equal(fallbacks,forcedRepair?1:0,'Fixed-slot qualification requires expected fallback count')"])
    assert.ok(source.includes(anchor),anchor);
});

test('tiled comparison requires full coverage and explicit zero overflow',()=>{
  const source=readFileSync(new URL('../tools/helpers/atmosphere-budget-hdr.mjs',import.meta.url),'utf8');
  for(const anchor of ['assert.equal(viewWidth,512);assert.equal(viewHeight,320)',
    "assert.equal(overflow,0,'Tiled request overflow cannot qualify complete capture')",
    'tileOwner.submitted()', 'tileOwner.complete()', 'await device.queue.onSubmittedWorkDone()',
    'identities.add(key)'])assert.ok(source.includes(anchor),anchor);
});

test('host keeps full-resolution HDR gate and bounded record readback', () => {
  const source=readFileSync(new URL('../tools/helpers/atmosphere-budget-hdr.mjs',import.meta.url),'utf8');
  for(const anchor of ['const gatherCapacity=queryCapacity','assert.ok([4096,16384,65536].includes(queryCapacity))',
    'device.queue.writeBuffer(counterTexture,0,new Uint32Array([0,0,++gatherEpoch,0]))',
    'assert.equal(admitted,stored+overflow)',
    'records.subarray(0,stored*64)',
    "assert.ok(byteExact,'Instrumentation changed original HDR output bytes')",
    'sampleRead?.destroy();sampleBuffer?.destroy();counterRead?.destroy();counterTexture?.destroy();'])
    assert.ok(source.includes(anchor),anchor);
});
