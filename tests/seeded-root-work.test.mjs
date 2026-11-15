import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildSeededPrimaryFixture} from '../tools/helpers/seeded-primary-fixture.mjs';
import {createRasterSeedDispatches} from '../shaders/webgpu/raster-seed-dispatch.mjs';
import {instrumentSeededRootWork} from '../tools/helpers/seeded-root-work.mjs';
const f=await buildSeededPrimaryFixture(),window={};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector,original=createRasterSeedDispatches(f.canonicalSource,selector).fallback;
const code=instrumentSeededRootWork(original,selector),fn=(s,n)=>selector.functionRange(s,n).text;
test('work instrumentation preserves sample/root arithmetic and all canonical return values',()=>{
  assert.equal(fn(code,'globalReliefTraceSample').replace('\n  qaRootWorkCalls+=1u;',''),fn(original,'globalReliefTraceSample'));
  assert.equal(fn(code,'intersectGlobalReliefDistance').replace('\n  qaRootWorkExhausted=1u;',''),fn(original,'intersectGlobalReliefDistance'));
  const root=fn(code,'intersectGlobalReliefDistance');
  assert.equal(root.split('qaRootWorkExhausted=1u;').length,2);
  assert.match(root,/qaRootWorkExhausted=1u;\s*return miss;\s*}$/);
  assert.ok(root.includes('if (!globalReliefEnabled()) { return miss; }'));
  assert.ok(root.includes('if (tNext >= tExit - 1.0e-12) { return miss; }'));
  for(const name of ['traceScene','traceOpaqueSceneResult','rasterSeedValid','storePrimaryHit'])assert.equal(fn(code,name),fn(original,name));
  const main=fn(code,'traceRasterFallbackMain').replace('  qaRootWorkCalls=0u;qaRootWorkExhausted=0u;\n','')
    .replace('\n  qaRootWork[u32(pixel.y)*dims.x+u32(pixel.x)]=qaRootWorkCalls|(qaRootWorkExhausted<<31u);','');
  assert.equal(main,fn(original,'traceRasterFallbackMain'));
});
test('conflicting group, repeated instrumentation and entry drift reject',()=>{
  assert.throws(()=>instrumentSeededRootWork(code,selector));
  assert.throws(()=>instrumentSeededRootWork(original+'\n// @group(3)',selector));
  assert.throws(()=>instrumentSeededRootWork(original.replace('  storePrimaryHit(pixel, hit);','  changedStore(pixel,hit);'),selector));
});
const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('instrumented actual fallback compiles in native Naga',{skip:!existsSync(validator)},()=>{
  const r=spawnSync(validator,[],{input:code,windowsHide:true,timeout:30000});assert.ifError(r.error);assert.equal(r.status,0,String(r.stderr));
});
