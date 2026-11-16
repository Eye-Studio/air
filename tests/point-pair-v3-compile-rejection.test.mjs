import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
test('correct early-injection run retains internal deadline rejection without claiming image acceptance',async()=>{
  const bytes=await readFile(new URL('../docs/evidence/pair-v3-fast-path-compile-rejection-20261116.zip',import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'4d2a12eaaed4acb7cf420ad3e6fefc5f47bc2b1a82af37025b041128e5a28b6c');
  const files=unzipSync(bytes),root='pair-v3-fast-path-full-rhi-early-20261116/';
  const b=n=>Buffer.from(files[root+n]),json=n=>JSON.parse(b(n));
  const owner=json('owner.json');assert.equal(owner.pid,30328);assert.equal(owner.code,1);
  assert.equal(owner.deadlineExpired,false);assert.equal(owner.passed,false);
  assert.match(b('stderr.log').toString(),/Bootstrap preparation deadline/);
  assert.match(b('stdout.log').toString(),/ready directLighting \(268755 ms\)/);
  assert.equal(json('probe/source-provenance.json').qaHooks.beforePipelineFactoryLoad,true);
  const final=json('probe/final-progress.json');assert.deepEqual(final.errors,[]);assert.deepEqual(final.diagnostics,[]);
  for(const name of ['report.json','bootstrap-actor-control.json','pair-v3-fast-path-sources.json'])
    assert.equal(files[root+'probe/'+name],undefined);
  assert.ok(b('probe/bootstrap-preview.rgba').length>0);
});
