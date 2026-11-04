import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyWindowsImports} from '../tools/windows-runtime-policy.mjs';

test('VC runtime dependencies include delay imports, case aliases and adjacent C++ runtimes',()=>{
  const result=classifyWindowsImports({machine:'x64',imports:['KERNEL32.dll','MSVCP140.dll','kernel32.dll'],
    delayImports:['VCRUNTIME140_1.dll','MSVCP140_ATOMIC_WAIT.dll','CONCRT140.dll']});
  assert.deepEqual(result.vcRuntimeNames,['concrt140.dll','msvcp140.dll','msvcp140_atomic_wait.dll','vcruntime140_1.dll']);
  assert.deepEqual(result.systemContractNames,['kernel32.dll']);
  assert.equal(result.staticVcImportsAbsent,false);
  assert.equal(result.publicationReady,false);
});
test('unknown imports stay open; no static VC imports does not certify dynamic loader closure',()=>{
  const result=classifyWindowsImports({machine:'x64',imports:['api-ms-win-core-synch-l1-2-0.dll','Mystery.dll'],delayImports:[]});
  assert.deepEqual(result.unclassifiedNames,['mystery.dll']);
  assert.equal(result.staticVcImportsAbsent,true);
  assert.equal(result.dynamicLoadsInspected,false);
  assert.equal(result.requiredSeparateChecks.length,3);
  assert.equal(result.publicationReady,false);
});
test('debug VC runtime DLLs cannot pass the static-runtime gate as merely unknown',()=>{
  const result=classifyWindowsImports({machine:'x64',imports:['MSVCP140D.dll','VCRUNTIME140D.dll','MSVCRTD.dll'],delayImports:['VCRUNTIME140_1D.dll']});
  assert.equal(result.staticVcImportsAbsent,false);
  assert.equal(result.vcRuntimeNames.length,4);
  assert.deepEqual(result.unclassifiedNames,[]);
});
test('unsafe and unbounded policy inputs cannot bypass the PE name contract',()=>{
  for(const inspection of [{machine:'arm64',imports:[],delayImports:[]},
    {machine:'x64',imports:['../x.dll'],delayImports:[]},
    {machine:'x64',imports:Array(4097).fill('x.dll'),delayImports:[]}]) {
    assert.throws(()=>classifyWindowsImports(inspection));
  }
});
