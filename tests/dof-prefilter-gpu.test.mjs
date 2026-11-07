import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { dofPrefilterFixtureFrame, decodeHalf } from '../tools/dof-prefilter-gpu.mjs';

test('prefilter GPU source/frame/readbacks match the standalone dispatch receipt', async () => {
  const base=new URL('../docs/evidence/dof-prefilter-20261107/',import.meta.url);
  const report=JSON.parse(readFileSync(new URL('report.json',base),'utf8'));
  const source=readFileSync(new URL('prefilter.wgsl',base),'utf8');
  const {ray}=await loadRayTransport('glass');
  assert.equal(source,ray.createRayDofPrefilterWGSL());
  assert.equal(createHash('sha256').update(source).digest('hex'),report.sourceSha256);
  assert.deepEqual(readFileSync(new URL('frame.bin',base)),Buffer.from(dofPrefilterFixtureFrame()));
  assert.equal(report.passed,true);assert.equal(report.omissionPoison,true);assert.equal(report.paddingPoison,true);
  assert.deepEqual(report.errors,[]);
  for(const [i,name] of ['near','far','radii'].entries()) {
    const bytes=readFileSync(new URL(name+'.bin',base));assert.equal(bytes.length,512);
    const words=new Uint16Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
    assert.deepEqual(Array.from(words.slice(0,4),decodeHalf),report.planes[i]);
    for(const offset of [4,128,132])for(let c=0;c<4;c++)assert.equal(words[offset+c],0x7e00);
  }
  assert.deepEqual(report.planes.slice(0,2),[[4,2,1,.5],[4,2,1,.5]]);
});
