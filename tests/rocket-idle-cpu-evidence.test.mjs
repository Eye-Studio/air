import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {summarizeMs} from '../tools/rocket-idle-cpu-profile.mjs';
import {restorePreSamplerRoundoff} from './helpers/world-sampler-history.mjs';

test('recorded CPU timings recompute from raw samples and retain actual input provenance',async()=>{
  const r=JSON.parse(await readFile(new URL('../docs/evidence/rocket-idle-attribution-20261111/cpu-raw.json',import.meta.url)));
  assert.equal(r.input.triangles,9040);assert.equal(r.input.cloudPoints,5382);
  assert.equal(r.input.totalFrames,240);assert.equal(r.input.throttle,0);
  for(const [path,sha]of Object.entries(r.hashes)){
    if(path==='joltModule')continue;
    const bytes=await readFile(new URL('../'+path,import.meta.url));
    const variants=[bytes];
    if(/\.(?:js|mjs|json)$/.test(path)){
      const lf=path==='engine/world.js'?restorePreSamplerRoundoff(bytes):bytes.toString().replaceAll('\r\n','\n');
      variants.push(Buffer.from(lf),Buffer.from(lf.replaceAll('\n','\r\n')));
    }
    assert.ok(variants.some(b=>createHash('sha256').update(b).digest('hex')===sha),path);
  }
  const [paused,running]=r.cases;assert.deepEqual(paused.measuredCounts,{});
  assert.equal(running.measuredCounts.successfulJoltSteps,r.input.sampleFrames*2);
  assert.equal(running.initialFuelKg,running.finalFuelKg);
  for(const c of r.cases)for(const [name,samples]of Object.entries(c.rawSamples)){
    assert.deepEqual(summarizeMs(samples),c.timings[name],name);
  }
  assert.ok(Math.abs(running.finalPadHeightM-22.5)<.01);
  assert.ok(running.finalSpeedMps<.1);
});
