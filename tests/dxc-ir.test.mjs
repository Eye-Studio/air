import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeDxcIr} from '../tools/analyze-dxc-ir.mjs';
test('preserves decorated names containing at signs and counts each body',()=>{
  const r=analyzeDxcIr('define void @entry() {\r\n call void @"?f@@X"()\r\n ret void\r\n}\r\ndefine internal void @"?f@@X"() #1 {\r\n ; comment\r\n ret void\r\n}\r\n');
  assert.equal(r.functionCount,2);assert.equal(r.functions[1].name,'"?f@@X"');
  assert.equal(r.functions[0].calls,1);assert.equal(r.functions[0].lines,2);
});
test('rejects truncated or unsupported IR instead of giving partial counts',()=>{
  for(const s of ['', 'define void @a() {\n ret void', 'define broken', 'define void @a() {\ndefine void @b() {'])assert.throws(()=>analyzeDxcIr(s));
});
