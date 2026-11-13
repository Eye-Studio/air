import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { createRigidPrimaryWGSL } from '../shaders/webgpu/rigid-primary.mjs';

test('actual GPU planetary producer emits129 and decoded gravity while static outputs remain exact', () => {
  const files=unzipSync(readFileSync(new URL('../docs/evidence/planet-primary-material-20261113/gpu.zip',import.meta.url)));
  const read=n=>{assert.ok(files[n],n);return Buffer.from(files[n]);};
  const old=unzipSync(readFileSync(new URL('../docs/evidence/rigid-primary-mrt-20261109/gpu.zip',import.meta.url)));
  for(const n of Object.keys(old).filter(n=>n.endsWith('.bin')))assert.deepEqual(read('static/'+n),Buffer.from(old[n]),n);
  for(const kind of ['static','planet']){
    const report=JSON.parse(read(kind+'/report.json'));assert.equal(report.executionPassed,true);
    assert.equal(report.materialMode,kind);assert.deepEqual(JSON.parse(read(kind+'/errors.json')),[]);
    assert.equal(read(kind+'/material.wgsl').toString(),createRigidPrimaryWGSL({planetMaterial:kind==='planet'}));
    for(const control of report.records){
      const material=read(kind+'/'+control.name+'-hit2.bin'),decoded=read(kind+'/'+control.name+'-decoded.bin');let count=0;
      const view=new DataView(material.buffer,material.byteOffset,material.byteLength);
      for(let i=0;i<material.length/8;i++)if(view.getFloat16(i*8+4,true)===(kind==='planet'?129:128)){
        count++;assert.equal(decoded.readFloatLE(i*48+44),kind==='planet'?2:1);
      }
      assert.equal(count,control.surfaces);
    }
  }
});
