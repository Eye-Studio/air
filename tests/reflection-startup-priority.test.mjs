import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
test('mandatory constructor work precedes eager reflection admission',()=>{
  const owner=source.indexOf("      backend: 'webgpu'"),construct=source.slice(0,owner);
  const call='    ensureReflectionPasses().catch(reportReflectionFailure);';
  const at=construct.indexOf(call);
  assert.equal(construct.split(call).length,2);
  assert.ok(at>construct.indexOf('await createWebGPUPostPipelines('));
  assert.ok(at>construct.lastIndexOf('await '));
  assert.ok(source.slice(owner).includes('ensureReflectionPasses().catch(reportReflectionFailure)'));
});
test('background reflection failure is still handled without awaiting readiness',async()=>{
  const call=source.slice(0,source.indexOf("      backend: 'webgpu'")).match(/^    ensureReflectionPasses\(\)\.catch\(reportReflectionFailure\);$/m)?.[0];
  assert.ok(call);let reject;const errors=[],pending=new Promise((_,r)=>{reject=r;});
  const run=new Function('ensureReflectionPasses','reportReflectionFailure',call+'\nreturn "ready";');
  assert.equal(run(()=>pending,e=>errors.push(e)),'ready');
  const failure=new Error('compile failed');reject(failure);await Promise.resolve();assert.deepEqual(errors,[failure]);
});
