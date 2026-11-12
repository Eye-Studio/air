import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');

test('initial reflection admission follows all awaited mandatory constructor work',()=>{
  const post=source.indexOf('    const postPipelines = await createWebGPUPostPipelines(');
  const owner=source.indexOf("      backend: 'webgpu'");
  const construct=source.slice(0,owner);
  const eager='    ensureReflectionPasses().catch(reportReflectionFailure);';
  const at=construct.indexOf(eager);
  assert.ok(post>0&&at>post);assert.equal(construct.split(eager).length,2);
  assert.ok(at>construct.indexOf("await onStage('Character shadow GPU refit'"));
  assert.ok(at>construct.lastIndexOf('await '),'No mandatory await may be queued behind reflections');
  assert.ok(!construct.slice(at).includes('await '));
  assert.ok(source.slice(owner).includes('ensureReflectionPasses().catch(reportReflectionFailure)'),'Frame demand must still request missing reflections');
});
test('reflection request remains fire-and-forget with unchanged failure routing',async()=>{
  const call=source.slice(0,source.indexOf("      backend: 'webgpu'")).match(/^    ensureReflectionPasses\(\)\.catch\(reportReflectionFailure\);$/m)?.[0];
  assert.ok(call);
  const errors=[];let reject;
  const pending=new Promise((_,r)=>{reject=r;});
  const construct=new Function('ensureReflectionPasses','reportReflectionFailure',call+'\nreturn "ready";');
  assert.equal(construct(()=>pending,error=>errors.push(error)),'ready');
  const failure=new Error('compile failed');reject(failure);await Promise.resolve();
  assert.deepEqual(errors,[failure]);
});
