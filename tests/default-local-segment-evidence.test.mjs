import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

const archive=await readFile(new URL('../docs/evidence/default-local-segment-20261110/qualification.zip',import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(sha(archive),'3bba9e860e7bb675662ef6ca6e284ff5c8d0504ff1381c495a869ef931ab24f8');
const entries=unzipSync(archive),get=name=>Buffer.from(entries[name]);
const report=JSON.parse(get('probe/report.json'));
test('default graph receipt is terminal, measured and byte-authenticated',()=>{
  const owner=JSON.parse(get('owner.json'));
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.equal(report.variant,'default-segment-cost');
  assert.deepEqual(report.errors,[]);assert.equal(report.records.length,32);
  for(const [name,pin]of Object.entries(report.pins)){
    const bytes=get('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
});
test('every complete HDR image and timestamp agrees with the retained default comparison',()=>{
  for(const mode of [0,2,3,-1]){
    const expected=get(`probe/mode-${mode}-baseline-0.bin`);
    assert.equal(expected.length,320*192*8);
    for(const name of ['baseline','candidate'])for(let sample=0;sample<4;sample++){
      assert.deepEqual(get(`probe/mode-${mode}-${name}-${sample}.bin`),expected);
      const rows=report.records.filter(r=>r.mode===mode&&r.name===name&&r.sample===sample);
      assert.equal(rows.length,1);
      const ticks=get(`probe/mode-${mode}-${name}-${sample}-timestamps.bin`);
      const ms=Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6;
      assert.ok(ms>0&&Number.isFinite(ms));assert.equal(rows[0].gpuMs,ms);
    }
  }
  assert.ok(JSON.parse(get('probe/local-light-witness.json')).headlampWitnessChannels>100);
});
test('archive holds five original stages and only the local stage changes',()=>{
  const a=JSON.parse(get('probe/baseline-manifest.json'));
  const b=JSON.parse(get('probe/candidate-manifest.json'));
  assert.equal(a.bytesPerPixel,16);assert.equal(b.bytesPerPixel,16);
  assert.deepEqual(a.stageOrder,b.stageOrder);assert.equal(a.stages.length,5);
  for(const name of ['directPrepare','directSolarVisibility','directSolarLighting','directCompose'])
    assert.deepEqual(get(`probe/baseline-${name}.wgsl`),get(`probe/candidate-${name}.wgsl`));
  assert.notDeepEqual(get('probe/baseline-directLighting.wgsl'),get('probe/candidate-directLighting.wgsl'));
  const timings=report.compiles;
  assert.ok(timings.find(c=>c.label==='candidate-directLighting').ms>0);
  for(const name of ['directPrepare','directSolarVisibility','directSolarLighting','directCompose'])
    assert.equal(timings.find(c=>c.label==='candidate-'+name).cached,true);
});
