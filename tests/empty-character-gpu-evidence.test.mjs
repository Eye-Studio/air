import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('release candidate retains exact GPU prefix bytes across empty/active/removal transitions',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/empty-character-upload-20261113/gpu.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json']));assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.deepEqual(report.records.map(r=>r.uploads),[0,1,1,1,0]);
  for(const r of report.records){
    const raw=Buffer.from(files[r.name+'.bin']);assert.equal(raw.length,525056);
    assert.equal(r.bytes,r.uploads*525056);
    for(let i=0;i<raw.length/4;i++){
      const active=r.name==='active'||r.name==='mutated';
      assert.equal(raw.readFloatLE(i*4),active&&i<16?(r.name==='mutated'&&i===0?7:3):0);
    }
  }
  const block=source=>source.slice(source.indexOf('      const hasLegacyCharacterPayload ='),source.indexOf('      if (shadowBvh) {',source.indexOf('      const hasLegacyCharacterPayload ='))).replaceAll('\r\n','\n');
  const current=readFileSync(new URL('../rhi/webgpu-scene-buffers.js',import.meta.url),'utf8');
  const archived=Buffer.from(files['scene-buffers.js']).toString();
  assert.ok(block(current).length>500);assert.equal(block(current),block(archived));
});


