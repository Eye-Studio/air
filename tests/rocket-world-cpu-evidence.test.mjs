import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {summarizeMs} from '../tools/rocket-idle-cpu-profile.mjs';
import {restorePreSamplerRoundoff} from './helpers/world-sampler-history.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
const base=new URL('../docs/evidence/rocket-idle-attribution-20261111/',import.meta.url);

test('actual world CPU cases retain identical terrain and improve rotation cache cadence without dropping timed refreshes',async()=>{
  const before=JSON.parse(await readFile(new URL('world-cpu.json',base)));
  const after=JSON.parse(await readFile(new URL('world-cpu-after.json',base)));
  assert.equal(before.packetSha256,after.packetSha256);
  for(const [r,historical]of[[before,true],[after,false]]){
    assert.equal(r.view.realdata.reliefVersion,3);
    for(const [path,hash]of Object.entries(r.hashes)){
      let source=(await readFile(new URL('../'+path,import.meta.url),'utf8')).replaceAll('\r\n','\n');
      if(path==='engine/world.js'&&historical)source=restorePreSamplerRoundoff(source);
      assert.equal(sha(source),hash,path);
    }
    for(const c of r.cases){assert.equal(c.samples,60);
      for(const [name,samples]of Object.entries(c.raw))assert.deepEqual(summarizeMs(samples),c.timings[name]);
    }
  }
  assert.deepEqual(before.cases.map(c=>c.sampler.queries),[14,14,56]);
  assert.deepEqual(after.cases.map(c=>c.sampler.queries),[14,14,14]);
  assert.deepEqual(after.cases.slice(0,2).map(c=>c.queryCounts),before.cases.slice(0,2).map(c=>c.queryCounts));
  const current=await readFile(new URL('../engine/world.js',import.meta.url),'utf8');
  assert.throws(()=>restorePreSamplerRoundoff(current+'\n// unrelated drift'));
});
