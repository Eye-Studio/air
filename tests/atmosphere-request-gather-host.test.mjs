import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createAtmosphereBudgetHDR} from '../tools/helpers/atmosphere-budget-hdr.mjs';

test('gather excludes timing, quadrature and sampled record modes', () => {
  const save=()=>{};
  for(const options of [{gatherRequests:true},
    {gatherRequests:true,attributeQueries:true,attributeSamples:true},
    {gatherRequests:true,attributeQueries:true,pairedTiming:true},
    {gatherRequests:true,attributeQueries:true,reuseQuadrature:true}])
    assert.throws(()=>createAtmosphereBudgetHDR({save,...options}));
  assert.ok(createAtmosphereBudgetHDR({save,gatherRequests:true,attributeQueries:true}));
});

test('host keeps full-resolution HDR gate and bounded record readback', () => {
  const source=readFileSync(new URL('../tools/helpers/atmosphere-budget-hdr.mjs',import.meta.url),'utf8');
  for(const anchor of ['const gatherCapacity=4096',
    'device.queue.writeBuffer(counterTexture,0,new Uint32Array(2))',
    'assert.equal(admitted,stored+overflow)',
    'records.subarray(0,stored*64)',
    "assert.ok(byteExact,'Instrumentation changed original HDR output bytes')",
    'sampleRead?.destroy();sampleBuffer?.destroy();counterRead?.destroy();counterTexture?.destroy();'])
    assert.ok(source.includes(anchor),anchor);
});
