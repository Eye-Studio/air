import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
test('actual owned atmospheric map pipeline preserves qualified numerical buffers',()=>{
  const load=name=>unzipSync(readFileSync(new URL('../docs/evidence/'+name+'/gpu.zip',import.meta.url)));
  const files=load('atmosphere-shadow-map-owned-20261113'),prior=load('atmosphere-shadow-map-runtime-20261113');
  const report=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.mode,'owned');assert.equal(report.passed,true);assert.equal(report.executionPassed,true);
  assert.deepEqual(report.failures,[]);assert.deepEqual(report.errors,[]);assert.equal(report.records.length,6);
  for(const r of report.records)assert.deepEqual(files[r.name+'.bin'],prior[r.name+'.bin'],r.name);
  for(const path of ['rhi/atmosphere-shadow-map-pass.mjs','rhi/gpu-buffer-retirement.mjs'])
    assert.equal(Buffer.from(files['source-'+path.replaceAll('/','__')]).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
