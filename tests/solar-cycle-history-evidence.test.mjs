import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('actual history owner GPU readbacks preserve six pixel states over reset and reuse',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-cycle-history-20261113/gpu.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.records.length,14);
  for(const record of report.records) {
    const raw=Buffer.from(record.hex,'hex'),n=record.step===13?1:Math.min(record.step+1,12);
    assert.equal(raw.length,96);assert.equal(record.reset,record.step===0||record.step===13);
    assert.equal(record.reuse,record.step===12);assert.equal(record.phase,Math.min(n-1,11));
    for(let pixel=0;pixel<6;pixel++) {
      assert.equal(raw.readFloatLE(pixel*16),n*(n+1)/2);
      assert.equal(raw.readFloatLE(pixel*16+4),n*(pixel+1));
      assert.equal(raw.readFloatLE(pixel*16+8),0);assert.equal(raw.readUInt32LE(pixel*16+12),(1<<n)-1);
    }
  }
  // Historical two-binding owner at a703ca85f, not the newer packed owner.
  assert.equal(createHash('sha256').update(files['rhi__solar-cycle-history.mjs']).digest('hex'),
    'e041a8867e8ee99c4c0b4aa55c1258aa6ba274342c7e7bd8a5c878d2aad3a981');
  for(const path of ['engine/render/solar-cycle-lifecycle.mjs','tools/solar-cycle-history-gpu.mjs'])
    assert.equal(Buffer.from(files[path.replaceAll('/','__')]).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
