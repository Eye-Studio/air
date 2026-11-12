import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../docs/evidence/atmosphere-bounded-cooperative-compile-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
test('real corrected cooperative pipelines compile while initial typing failure remains recorded',()=>{
  const failed=JSON.parse(read('initial-failed-owner.json'));assert.equal(failed.passed,false);assert.equal(failed.code,1);
  const diagnostics=JSON.parse(read('initial-failed-diagnostics.json'));assert.ok(diagnostics.some(item=>item.type==='error'&&item.message.includes('vec2<i32>')));
  const report=JSON.parse(read('report.json'));assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(JSON.parse(read('owner.json')).passed,true);
  assert.deepEqual(report.stages.map(stage=>stage.name),['boundedCooperative','boundedCooperativeCounts']);
  for(const stage of report.stages){
    const source=read(stage.name+'.wgsl');assert.equal(createHash('sha256').update(source).digest('hex'),stage.sha256);
    assert.equal(stage.compiled,true);assert.equal(stage.validationError,null);
  }
  assert.ok(!read('boundedCooperative.wgsl').includes(Buffer.from('@group(2)')));
  assert.ok(read('boundedCooperativeCounts.wgsl').includes(Buffer.from('qaBcQueryCounts[index]=queries')));
});
