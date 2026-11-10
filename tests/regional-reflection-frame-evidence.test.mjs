import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {summarizeRegionalReflection} from '../tools/helpers/regional-reflection-witnesses.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const bytes=await readFile(new URL('../docs/evidence/regional-reflection-frame-20261110/qualification.zip',import.meta.url));
assert.equal(sha(bytes),'3546ffdb4d0e6be137be24fcaa651de920e47a7456b70ead4bda58e44e22446f');
const zip=unzipSync(bytes),index=JSON.parse(Buffer.from(zip['index.json']));
const get=name=>{
  const pin=index.entries[name];assert.ok(pin,name);const b=Buffer.from(zip['blobs/'+pin.sha256]);
  assert.equal(b.length,pin.bytes);assert.equal(sha(b),pin.sha256);return b;
};
const report=JSON.parse(get('probe/report.json'));
test('integrated regional frame is terminal with 84 exact primary/HDR buffers and real timestamps',()=>{
  const owner=JSON.parse(get('owner.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.records.length,12);
  for(const [name,pin]of Object.entries(report.pins)){
    const value=get('probe/'+name);assert.equal(value.length,pin.bytes);assert.equal(sha(value),pin.sha256);
  }
  for(const terrain of ['resident','relief-only'])for(const name of ['full','regional-v1'])for(let sample=0;sample<3;sample++){
    for(const binding of [0,1,2,3,4,5,9])
      assert.deepEqual(get(`probe/${terrain}-${name}-${sample}-${binding}.bin`),get(`probe/${terrain}-full-0-${binding}.bin`));
    const ticks=get(`probe/${terrain}-${name}-${sample}-ticks.bin`);
    const rows=report.records.filter(r=>r.terrain===terrain&&r.name===name&&r.sample===sample);
    assert.equal(rows.length,1);assert.equal(rows[0].gpuMs,Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6);
  }
});
test('actual reflective sphere, opaque hit, sky miss and unmasked fine surface witnesses are required',()=>{
  const f=get('probe/frame.bin'),r=get('probe/scene-18.bin');
  const frame=new Float32Array(f.buffer,f.byteOffset,f.length/4),relief=new Float32Array(r.buffer,r.byteOffset,r.length/4);
  assert.equal(frame[15],1);assert.equal(frame[18],1);assert.equal(frame[17],0);
  assert.ok(get('probe/relief-only-terrain.bin').every(b=>b===0));
  for(const terrain of ['resident','relief-only'])for(const name of ['full','regional-v1']){
    const w=summarizeRegionalReflection({frame,relief,manifest:JSON.parse(get(`probe/${name}-specular-manifest.json`)),
      scratch:get(`probe/${terrain}-${name}-scratch.bin`),primaryHit:get(`probe/${terrain}-${name}-0-0.bin`),
      primaryColor:get(`probe/${terrain}-${name}-0-1.bin`),primaryMaterial:get(`probe/${terrain}-${name}-0-2.bin`)});
    assert.equal(w.spheres,3342);assert.equal(w.active,3342);assert.ok(w.hits>2600&&w.misses>600);
    assert.equal(w.fineSupportHits,terrain==='resident'?914:933);
  }
});
test('reflection OFF and every omitted required stage produce genuinely different RGB',()=>{
  for(const terrain of ['resident','relief-only']){
    const on=get(`probe/${terrain}-regional-v1-0-9.bin`);
    for(const control of ['off','omit-specularExpand','omit-specularLighting','omit-specularSolarLighting','omit-specularCompose']){
      const other=get(`probe/${terrain}-${control}.bin`);let changed=0;
      for(let i=0;i<256*192;i++)for(let c=0;c<3;c++)if(on.readUInt16LE(i*8+c*2)!==other.readUInt16LE(i*8+c*2))changed++;
      assert.ok(changed>100,control);
    }
  }
});
