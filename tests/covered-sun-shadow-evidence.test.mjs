import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createCoveredStaticSunShadowLookupWGSL} from '../shaders/webgpu/static-sun-shadow.mjs';
test('actual GPU covered lookup matches all controls and untouched tail',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/covered-sun-shadow-20261113/gpu.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.passed,true);assert.equal(report.records.length,16);assert.deepEqual(report.errors,[]);
  assert.ok(Buffer.from(files['probe.wgsl']).toString().startsWith(createCoveredStaticSunShadowLookupWGSL()));
  assert.equal(Buffer.from(files['source.mjs']).toString().replaceAll('\r\n','\n'),
    readFileSync(new URL('../shaders/webgpu/static-sun-shadow.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n'));
  const raw=Buffer.from(files['output.bin']);
  for(const [i,r]of report.records.entries())assert.deepEqual([raw.readFloatLE(i*8),raw.readFloatLE(i*8+4)],r.expected,r.name);
  for(let i=report.records.length*8;i<raw.length;i+=4)assert.equal(raw.readFloatLE(i),-7);
});
