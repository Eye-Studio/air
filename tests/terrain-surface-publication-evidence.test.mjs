import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
const load=(name,hash)=>{
  const zip=readFileSync(new URL('../docs/evidence/'+name,import.meta.url));
  assert.equal(createHash('sha256').update(zip).digest('hex'),hash);return unzipSync(zip);
};
const actual=load('terrain-surface-publication-20261115.zip','ae22063dba55fd266f214173d43fd32e9a30c75adf707f7b92a45bdb422632ba');
const prior=load('adaptive-relief-ray-plane-20261115.zip','3ba2cf6412137665a267291983b8a12d611e196a7676229cf9e9e25e0424654e');
test('actual published paired owner preserves qualified raw GPU depths and query bytes',()=>{
  const owner=JSON.parse(Buffer.from(actual['owner.json']));assert.equal(owner.passed,true);assert.equal(owner.code,0);
  assert.equal(owner.deadlineExpired,false);assert.equal(owner.killError,null);
  for(const name of ['packet.bin','positions.bin','indices.bin','rays.bin','uniforms.bin','raster.wgsl','triangle.wgsl',
    'gpu-query.bin']){
    assert.ok(Buffer.from(actual['probe/'+name]).equals(Buffer.from(prior['probe/'+name])),name);
  }
  // Texture-to-buffer row padding is unspecified; compare only copied texels.
  const size=65,stride=Math.ceil(size*16/256)*256;
  for(const shift of [0,1]){
    const a=Buffer.from(actual[`probe/shift-${shift}-hit.bin`]),b=Buffer.from(prior[`probe/shift-${shift}-hit.bin`]);
    assert.equal(a.length,stride*size);assert.equal(b.length,stride*size);
    for(let row=0;row<size;row++)for(let col=0;col<size;col++){
      const at=row*stride+col*16;
      assert.equal(a.readUInt32LE(at+12),b.readUInt32LE(at+12),'Depth bytes');
      for(let k=0;k<3;k++)assert.ok(Math.abs(a.readFloatLE(at+k*4)-b.readFloatLE(at+k*4))<1e-6,'Normal rounding');
    }
  }
  const report=JSON.parse(Buffer.from(actual['probe/report.json']));assert.equal(report.ownerMode,'published');
  assert.equal(report.accepted,true);assert.equal(report.records[0].maxErrorMeters,0.00011538201670191484);
  assert.equal(report.records[0].pixels,4225);assert.equal(report.records[1].gatePassed,true);
});
