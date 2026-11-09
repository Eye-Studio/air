import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {restoreInlineSkyFrame} from './helpers/sky-frame-extraction-revision.mjs';

test('sky frame extraction authenticates both files and preserves original executed bytes',async()=>{
  const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
  const host=await read('rhi/webgpu-sky-indirect.mjs');
  const pure=await read('engine/render/sky-indirect-frame.mjs');
  const archived=await read('docs/evidence/sky-indirect-integration-20261109/source-rhi__webgpu-sky-indirect.mjs');
  assert.equal(restoreInlineSkyFrame(host,pure),archived.replaceAll('\r\n','\n'));
  assert.throws(()=>restoreInlineSkyFrame(host+'\n',pure));
  assert.throws(()=>restoreInlineSkyFrame(host,pure.replace('!==128','!==124')));
});
