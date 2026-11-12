import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const root=new URL('../docs/evidence/atmosphere-scalar-validation-gpu-20261112/',import.meta.url);
const read=name=>readFileSync(new URL(name,root));
test('retained GPU validator rejects all corrupted/stale/nonfinite cases without mutating records',()=>{
  assert.equal(JSON.parse(read('owner.json')).passed,true);
  const report=JSON.parse(read('report.json'));assert.equal(report.passed,true);assert.equal(report.cases.length,15);
  for(const item of report.cases){
    const input=read(item.name+'-input.bin'),actual=read(item.name+'-actual.bin');
    assert.equal(input.length,96);assert.equal(actual.length,96);assert.equal(actual.readUInt32LE(4),item.expected);
    const restored=Buffer.from(actual);input.copy(restored,4,4,8);assert.ok(restored.equals(input),item.name);
  }
});
