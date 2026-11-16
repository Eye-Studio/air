import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createPackedReliefTileSampler} from '../engine/world/packed-relief-tile-sampler.mjs';

test('shared radial solver extraction preserves pre-change sampler coordinates and counters',()=>{
  const frame={cameraPosition:[0,0,100010],bodyCenter:[0,0,0],bodyRadius:100000,cameraHeight:10};
  const surface={referenceOnly:true,runtimeAdmitted:false,
    samplePosition:p=>({field:Math.hypot(...p)-100000-10-.01*p[0]+.03*p[1]})};
  const sampler=createPackedReliefTileSampler({surface,frame,latitude:[-.001,.001],longitude:[-.001,.001]});
  const result={frame:sampler.frame,
    positions:[[0,0],[1,0],[0,1],[1,1],[.5,.5],[.25,.75]].map(([u,v])=>sampler.sample(u,v)),
    statistics:sampler.statistics()};
  // Captured while the original sampler was unmodified, before extraction.
  assert.equal(createHash('sha256').update(JSON.stringify(result)).digest('hex'),
    '83e08e713a99dc1cf0bc162f98e0b7fd60925cdfec45d98982aeb8c380b59917');
  assert.equal(result.statistics.sampleCalls,14);
});
