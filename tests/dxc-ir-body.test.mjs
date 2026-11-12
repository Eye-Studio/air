import test from 'node:test';
import assert from 'node:assert/strict';
import {compareDxcEntryBodies} from '../tools/compare-dxc-ir-body.mjs';
const ir=body=>'%dx.types.X = type { i32 }\ndefine void @dawn_entry_point() {\n'+body+'\n}\n!1 = !{i32 1}\n!2 = !{i32 1}\n';
test('SSA and block names/debug-only attachments do not change ordered instructions',()=>{
  const a=ir(' %value = add i32 1, 2, !dbg !99\n br label %done\ndone:\n %r = mul i32 %value, 3, !dx.precise !1\n ret void');
  const b=ir(' %1 = add i32 1, 2\n br label %2\n; <label>:2\n %3 = mul i32 %1, 3, !dx.precise !2\n ret void');
  assert.equal(compareDxcEntryBodies(a,b).identical,true);
  for(const changed of [b.replace('1, 2','1, 4'),b.replace('mul i32 %1','mul i32 1'),b.replace('mul','add'),b.replace(', !dx.precise !2','')]){
    assert.equal(compareDxcEntryBodies(a,changed).identical,false);
  }
});
test('unknown semantic metadata and malformed or multiple entry definitions reject',()=>{
  assert.throws(()=>compareDxcEntryBodies(ir(' ret void, !range !1'),ir(' ret void')),/Unsupported/);
  assert.throws(()=>compareDxcEntryBodies('define void @other() {\n}\n',ir(' ret void')),/exact entry/);
  assert.throws(()=>compareDxcEntryBodies(ir(' ret void')+ir(' ret void'),ir(' ret void')),/exact entry/);
});
