import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('browser qualification page runs the explicit shared host and preserves scope',()=>{
  const html=read('tests/packed-relief-worker-browser.html'),source=read('tests/packed-relief-worker-browser.mjs');
  assert.match(html,/packed-relief-worker-browser.mjs/);assert.match(source,/createBrowserPackedReliefPreparation/);
  assert.match(source,/crypto.subtle.digest/);assert.ok(source.includes('owner?.dispose()'));
  assert.match(source,/no GPU, image or FPS acceptance/);
  const receipt=JSON.parse(read('docs/evidence/packed-relief-worker-browser-20261115.json'));
  assert.equal(receipt.accepted,true);assert.equal(receipt.triangles,16974);assert.equal(receipt.sampleCalls,246359);
  assert.equal(receipt.holdout.aboveTarget,0);assert.equal(receipt.callerPacketStillOwned,true);
  assert.match(receipt.provenance,/Transcribed/);assert.ok(receipt.heartbeats>0);
});
test('worker dependency graph bundles for browser without Node polyfills or disk output',async()=>{
  const result=await build({entryPoints:[new URL('../env/browser/packed-relief-preparation-worker.mjs',import.meta.url).pathname.replace(/^\/(\w:)/,'$1')],
    bundle:true,write:false,format:'esm',platform:'browser',target:['es2020']});
  assert.equal(result.outputFiles.length,1);assert.match(result.outputFiles[0].text,/sampled-target-met/);
  assert.doesNotMatch(result.outputFiles[0].text,/node:worker_threads|require\("node:/);
});
