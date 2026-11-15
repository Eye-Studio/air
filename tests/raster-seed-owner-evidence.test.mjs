import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import vm from 'node:vm';
import {buildSeededPrimaryFixture} from '../tools/helpers/seeded-primary-fixture.mjs';
const zip=readFileSync(new URL('../docs/evidence/raster-seed-owner-20261115.zip',import.meta.url));
assert.equal(createHash('sha256').update(zip).digest('hex'),'f5463bf07aebc1b91f66070ed304cfa6c4abec7be85e828b8c6190ff330ad537');
const files=unzipSync(zip),read=n=>Buffer.from(files[n]),json=n=>JSON.parse(read(n));

test('GPU owner archive pins the executed owner and canonical primary source',async()=>{
  assert.equal(read('raster-seed-primary-pass.mjs').toString(),readFileSync(new URL('../rhi/raster-seed-primary-pass.mjs',import.meta.url),'utf8'));
  const f=await buildSeededPrimaryFixture(),window={};
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  assert.equal(read('probe/canonical.wgsl').toString(),window.EngineWgslModuleSelector.selectStageModuleSource(f.canonicalSource,'traceMain'));
  const owner=json('owner.json');assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(owner.killError,null);assert.deepEqual(json('probe/report.json').errors,[]);
});

test('empty seed owner preserves all four real canonical primary buffers exactly',()=>{
  const baseline=read('probe/canonical.bin'),fallback=read('probe/fallback.bin');
  assert.equal(baseline.length,2048);assert.ok(baseline.equals(fallback));
  for(let y=0;y<2;y++)for(let x=0;x<4;x++)
    assert.ok(Number.isFinite(baseline.readFloatLE(y*256+x*16+12)));
  assert.equal(json('probe/report.json').canonicalFallbackExact,true);
});

test('real covered dispatch writes the known synthetic terrain normal and metric depth',()=>{
  const bytes=read('probe/covered.bin');assert.equal(bytes.length,2048);
  for(let y=0;y<2;y++)for(let x=0;x<4;x++){
    const at=y*256+x*16;assert.deepEqual(Array.from({length:4},(_,i)=>bytes.readFloatLE(at+i*4)),[0,1,0,10]);
  }
  assert.equal(json('probe/report.json').coveredPixels,8);assert.equal(json('probe/report.json').ordinaryAccepted,false);
});
