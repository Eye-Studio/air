import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../docs/evidence/atmosphere-horizon-repair-compile-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
test('retained four-stage GPU compilation binds actual solver-free fast source',()=>{
  const owner=JSON.parse(read('owner.json')),report=JSON.parse(read('report.json'));
  assert.equal(owner.passed,true);assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.stages.map(stage=>stage.name),['gather','query','fastResolve','repair']);
  for(const stage of report.stages){
    const code=read(stage.name+'.wgsl');assert.equal(createHash('sha256').update(code).digest('hex'),stage.sha256);
    assert.equal(stage.compiled,true);assert.equal(stage.validationError,null);
  }
  assert.ok(!read('fastResolve.wgsl').includes(Buffer.from('fn intersectGravityBody(')));
  assert.ok(read('repair.wgsl').includes(Buffer.from('fn intersectGravityBody(')));
});
