import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('zero-bias regional PCF matches four-ray footprint, not central visibility',()=>{
  const archive=name=>unzipSync(readFileSync(new URL('../docs/evidence/'+name+'/gpu.zip',import.meta.url)));
  const files=archive('regional-sun-shadow-zero-20261113'),previous=archive('regional-sun-shadow-20261113');
  const json=name=>JSON.parse(Buffer.from(files[name]));
  const report=json('report.json'),footprint=json('footprint-report.json'),meta=json('fixture.json');
  assert.equal(report.passed,false);assert.equal(report.failures.length,28);assert.deepEqual(report.errors,[]);
  assert.deepEqual(meta.rasterBias,{constant:0,slope:0});
  for(const name of ['vertices.bin','indices.bin','positions.bin','packet.bin','receiver.bin','rays.bin','probe.wgsl'])
    assert.deepEqual(files[name],previous[name],name+' unchanged between bias cohorts');
  assert.equal(footprint.records.length,128);
  let disagreement=0,maximum=0;
  for(let i=0;i<128;i++){
    const r=footprint.records[i];
    assert.equal(r.gpu,report.records[i].actual[1]);
    assert.equal(r.central,meta.expected[i].visibility);
    assert.ok(Math.abs(r.taps.reduce((s,t)=>s+t.weight,0)-1)<1e-12);
    assert.equal(r.footprint,r.taps.reduce((s,t)=>s+t.weight*t.lit,0));
    maximum=Math.max(maximum,Math.abs(r.footprint-r.gpu));
    if(r.central!==r.gpu){disagreement++;assert.ok(r.gpu>0&&r.gpu<1);}
  }
  assert.equal(disagreement,28);assert.equal(maximum,footprint.maximumFilterDifference);
  assert.ok(maximum<.0001,'diagnostic interpolation agreement, NOT central-ray acceptance');
});
