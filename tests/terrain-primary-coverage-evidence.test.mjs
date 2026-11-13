import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('actual planetary coverage restores underside without widening failed depth gate or changing static outputs',()=>{
  const load=path=>unzipSync(readFileSync(new URL('../'+path,import.meta.url)));
  const before=load('docs/evidence/terrain-primary-coverage-before-20261113/gpu.zip');
  const after=load('docs/evidence/terrain-primary-coverage-20261113/gpu.zip');
  const report=JSON.parse(Buffer.from(after['report.json'])),prior=JSON.parse(Buffer.from(before['report.json']));
  assert.equal(report.executionPassed,true);assert.equal(report.coverageAccepted,true);assert.equal(report.depthAccepted,false);
  assert.equal(prior.records.find(r=>r.name==='below').missing,4225);
  assert.deepEqual(report.errors,[]);assert.deepEqual(report.cleanupErrors,[]);
  for(const record of report.records){
    assert.equal(record.missing,0);assert.equal(record.unexpected,0);assert.equal(record.depthGateMeters,.002);
    const raw=Buffer.from(after[record.name+'-hit.bin']),oracle=JSON.parse(Buffer.from(after[record.name+'-oracle.json']));
    let hits=0;
    for(let i=0;i<65*65;i++){
      const depth=raw.readFloatLE(Math.floor(i/65)*record.bytesPerRow+i%65*16+12);
      const expected=oracle[i]?.triangle>=0&&oracle[i].t>0;
      assert.equal(depth>0,expected,record.name+':'+i);if(depth>0)hits++;
    }
    assert.equal(hits,record.expectedHits);
    if(record.name!=='below')assert.deepEqual(Buffer.from(after[record.name+'-hit.bin']),Buffer.from(before[record.name+'-hit.bin']));
  }
  const old=load('docs/evidence/rigid-primary-mrt-20261109/gpu.zip');
  for(const name of Object.keys(old).filter(n=>n.endsWith('.bin')))assert.deepEqual(Buffer.from(after['static/'+name]),Buffer.from(old[name]),name);
});
