import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('tiny GPU clear control retains responsive host observations, not an engine performance claim',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/queue-responsiveness-20261113/capture.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.diagnosticOnly,true);assert.deepEqual(report.errors,[]);assert.equal(report.records.length,512);
  for(const [index,r]of report.records.entries()){
    assert.equal(r.index,index);
    for(const key of ['waitMs','gpuMs','maximumObservedHeartbeatGapMs'])assert.ok(Number.isFinite(r[key])&&r[key]>=0);
    assert.ok(Number.isSafeInteger(r.heartbeatCount)&&r.heartbeatCount>=0);
    assert.ok(r.maximumObservedHeartbeatGapMs<=r.waitMs);
  }
  assert.equal(Math.max(...report.records.map(r=>r.waitMs)),2.774600000000646);
  assert.equal(Buffer.from(files['source.mjs']).toString().replaceAll('\r\n','\n'),
    readFileSync(new URL('../tools/queue-responsiveness-gpu.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
