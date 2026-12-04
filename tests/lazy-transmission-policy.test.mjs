import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const start=app.indexOf('function shouldUseLazyPrimaryTransmission(');
const end=app.indexOf('\nfunction createSceneScope()',start);
assert.ok(start>0&&end>start);
const context={URLSearchParams};vm.runInNewContext(app.slice(start,end),context);
const choose=patch=>context.shouldUseLazyPrimaryTransmission({scene:'earth',rocketMission:false,
  precisionQA:false,hostname:'airengine.tech',search:'',capable:true,water:false,stereo:false,compare:false,...patch});

test('ordinary dry mono Earth and Rocket defer primary-only preparation with explicit opt-out',()=>{
  for(const hostname of ['airengine.tech','192.168.2.80','localhost','127.0.0.1','[::1]']) {
    for(const patch of [{},{rocketMission:true}]) {
      assert.equal(choose({hostname,...patch}),true);
      for(const search of ['?lazyPrimaryTransmission=0','?lazyPrimaryTransmission=1&lazyPrimaryTransmission=0'])
        assert.equal(choose({hostname,search,...patch}),false);
    }
  }
});
test('other scenes, water and multi-view retain eager defaults',()=>{
  for(const scene of ['lab-room','orbit','lake','glass-liquid'])assert.equal(choose({scene}),false);
  for(const patch of [{water:true},{stereo:true},{compare:true},{capable:false},{precisionQA:true}])
    assert.equal(choose(patch),false);
  assert.equal(choose({rocketMission:true,water:true}),false);
  assert.equal(choose({rocketMission:true,stereo:true}),false);
  assert.equal(choose({rocketMission:true,compare:true}),false);
});
test('existing loopback-only opt-in remains explicit and never overrides precision or capability',()=>{
  const search='?framePerf=1&lazyPrimaryTransmission=1';
  for(const hostname of ['localhost','127.0.0.1','[::1]']) {
    assert.equal(choose({scene:'orbit',hostname,search}),true);
    assert.equal(choose({precisionQA:true,hostname,search}),false);
    assert.equal(choose({capable:false,hostname,search}),false);
    assert.equal(choose({scene:'orbit',hostname,search:search+'&lazyPrimaryTransmission=1'}),false);
  }
  assert.equal(choose({scene:'orbit',search}),false);
});
test('production bootstrap passes actual scene topology and current multi-view preference',()=>{
  assert.match(app,/const lazyPrimaryTransmission = shouldUseLazyPrimaryTransmission\(\{ scene: ACTIVE_SCENE, rocketMission,/);
  assert.match(app,/water: waterBodies.length > 0, stereo: enableStereo, compare: graphicsCompare.state.enabled/);
});
