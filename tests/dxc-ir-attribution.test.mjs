import test from 'node:test';
import assert from 'node:assert/strict';
import {attributeDxcIr} from '../tools/attribute-dxc-ir.mjs';
test('resolves lexical scope to original subprogram and exposes missing attribution',()=>{
  const text='define void @dawn_entry_point() {\n %1 = add i32 1, 2, !dbg !1\n ret void\n}\n!1 = !DILocation(line: 1, scope: !2)\n!2 = !DILexicalBlock(scope: !3)\n!3 = !DISubprogram(name: "original")\n';
  const r=attributeDxcIr(text);assert.equal(r.instructions,2);assert.equal(r.unattributed,1);
  assert.deepEqual(r.functions,[{name:'original',lines:1}]);
  assert.throws(()=>attributeDxcIr(text.replace('scope: !3','scope: !2')),/Cyclic/);
  assert.throws(()=>attributeDxcIr(text.replace('!2 = !DILexicalBlock(scope: !3)','')),/Missing/);
});
