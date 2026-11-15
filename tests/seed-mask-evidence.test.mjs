import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildSeedMaskFixture,checkSeedMask} from '../tools/helpers/seed-mask-fixture.mjs';

const zip=readFileSync(new URL('../docs/evidence/seed-mask-20261115.zip',import.meta.url));
assert.equal(createHash('sha256').update(zip).digest('hex'),'9460d1ac73c0afb2c29205819140708575cb7deebdc63db0649e08bdaa006399');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));
const f=await buildSeedMaskFixture();

test('archived seed masks rebuild from current decoder and exact input bytes',()=>{
  const owner=json('owner.json');assert.equal(owner.passed,true);assert.equal(owner.code,0);
  assert.equal(owner.deadlineExpired,false);assert.equal(owner.killError,null);
  assert.deepEqual(json('probe/report.json').errors,[]);
  for(const n of ['covered','fallback']){
    assert.equal(read('probe/'+n+'.wgsl').toString(),f[n]);
    assert.equal(read('probe/real-'+n+'.wgsl').toString(),f.realModules[n]);
    assert.deepEqual(json('probe/'+n+'-diagnostics.json'),[]);
  }
  for(const n of ['uniforms','metadata','hit','albedo','material'])
    assert.ok(read('probe/'+n+'.bin').equals(Buffer.from(f[n].buffer)));
});

test('GPU raw masks cover every pixel exactly once including invalid and stale seeds',()=>{
  const records=f.cases.map(c=>{
    for(const [suffix,value] of [['frame',c.frame],['meta',c.meta]])
      assert.ok(read('probe/'+c.name+'-'+suffix+'.bin').equals(Buffer.from(value.buffer)));
    return checkSeedMask(f,c.name,read('probe/'+c.name+'.bin'));
  });
  assert.deepEqual(records,json('probe/report.json').records);
  assert.equal(records.length,10);
});

test('missing, double or out-of-range writes cannot pass mask acceptance',()=>{
  for(const [offset,value] of [[0,0],[0,2],[4,0],[8,1],[128,0]]){
    const bytes=read('probe/valid.bin');bytes.writeUInt32LE(value,offset);
    assert.throws(()=>checkSeedMask(f,'valid',bytes));
  }
});
