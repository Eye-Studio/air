import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const root=new URL('../docs/evidence/post-tile-stages-gpu-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
test('recorded original and split tile kernels preserve all24 actual GPU outputs',()=>{
  const owner=JSON.parse(read('owner.json')),report=JSON.parse(read('report.json'));
  assert.equal(owner.passed,true);assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.resourcesDestroyed,59);
  for(let view=0;view<6;view++)for(let output=0;output<4;output++){
    const a=read(`canonical-${view}-${output}.f16.bin`),b=read(`candidate-${view}-${output}.f16.bin`);
    assert.equal(a.length,5120);assert.ok(a.equals(b));
    if(view===0)assert.ok(a.some(byte=>byte!==0),'Nonempty full-view witness');
  }
  assert.ok(!read('candidate-1-2.f16.bin').equals(read('candidate-2-2.f16.bin')),'Distinct stereo witnesses');
});
