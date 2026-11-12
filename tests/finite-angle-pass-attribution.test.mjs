import test from 'node:test';
import assert from 'node:assert/strict';
import {attributeFiniteAnglePasses} from '../tools/finite-angle-pass-attribution.mjs';
test('retained measured regression is localized to the changed atmosphere timing boundary',async()=>{
  const r=await attributeFiniteAnglePasses();assert.equal(r.accepted,false);assert.equal(r.states.length,12);
  assert.equal(r.archive,'254f0f7baefdf63f12ac6929dab022f25a5fa6cc96f9796939e937c3cf0da882');
  const ground=r.states.find(s=>s.name==='view-ground'),horizon=r.states.find(s=>s.name==='sun-0-horizon');
  assert.equal(ground.passes['pro-atmosphere'].canonical.medianMs,3.145728);
  assert.equal(ground.passes['pro-atmosphere'].candidate.medianMs,5.111808);
  assert.equal(horizon.passes['pro-atmosphere'].canonical.medianMs,53.08416);
  assert.equal(horizon.passes['pro-atmosphere'].candidate.medianMs,58.392576);
  for(const state of [ground,horizon]){
    assert.ok(state.passes['pro-atmosphere'].pairs.every(p=>p.deltaMedianMs>0));
    for(const name of ['pro-trace','direct-tiled-light-transport','specular-tiled-light-transport'])
      assert.equal(state.passes[name].deltaMedianMs,0);
    assert.equal(state.passes['exposure-meter-256-samples'].availability,'sparse');
    assert.equal(state.passes['exposure-meter-256-samples'].deltaMedianMs,null);
  }
});
