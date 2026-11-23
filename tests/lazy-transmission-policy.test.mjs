import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const rhi=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
const start=app.indexOf('function shouldUseLazyPrimaryTransmission(');
const end=app.indexOf('\nfunction createSceneScope()',start);
assert.ok(start>0&&end>start);
const context={URLSearchParams};vm.runInNewContext(app.slice(start,end),context);
const choose=patch=>context.shouldUseLazyPrimaryTransmission({scene:'earth',rocketMission:false,
  precisionQA:false,hostname:'airengine.tech',search:'',capable:true,water:false,stereo:false,compare:false,...patch});
const ascentFlag=patch=>context.shouldUseQaRocketAscentGlassPrefetch({
  hostname:'localhost',search:'?qaRocketAscentGlassPrefetch=1',rocketMission:true,
  lazyPrimaryTransmission:true,...patch});
const ascentGate=patch=>context.rocketAscentGlassPrefetchShouldRequest({
  enabled:true,coreReady:true,realSceneFrame:true,ascent:true,transmissionState:'unrequested',...patch});

test('ordinary dry mono Earth defers primary-only preparation with explicit opt-out',()=>{
  for(const hostname of ['airengine.tech','192.168.2.80','localhost','127.0.0.1','[::1]']) {
    assert.equal(choose({hostname}),true);
    for(const search of ['?lazyPrimaryTransmission=0','?lazyPrimaryTransmission=1&lazyPrimaryTransmission=0'])
      assert.equal(choose({hostname,search}),false);
  }
});
test('dry Rocket reuses Earth lazy default; other scenes, water and multi-view stay eager',()=>{
  assert.equal(choose({rocketMission:true}),true,
    'dry mono Rocket defers glass like Earth (launchpad off until view demand)');
  assert.equal(choose({rocketMission:true,search:'?lazyPrimaryTransmission=0'}),false,
    'explicit query opt-out restores eager Rocket glass');
  for(const scene of ['lab-room','orbit','lake','glass-liquid'])assert.equal(choose({scene}),false);
  for(const patch of [{water:true},{stereo:true},{compare:true},{capable:false},{precisionQA:true}])
    assert.equal(choose(patch),false);
  assert.equal(choose({rocketMission:true,water:true}),false, 'Rocket+water stays eager');
  assert.equal(choose({rocketMission:true,stereo:true}),false, 'Rocket+stereo stays eager');
  assert.equal(choose({rocketMission:true,compare:true}),false, 'Rocket+compare stays eager');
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
test('QA ascent glass prefetch opt-in is loopback+lazy Rocket only; default off',()=>{
  assert.equal(ascentFlag({}),true);
  for(const hostname of ['localhost','127.0.0.1','[::1]']) assert.equal(ascentFlag({hostname}),true);
  assert.equal(ascentFlag({hostname:'airengine.tech'}),false);
  assert.equal(ascentFlag({rocketMission:false}),false);
  assert.equal(ascentFlag({lazyPrimaryTransmission:false}),false);
  assert.equal(ascentFlag({search:''}),false);
  assert.equal(ascentFlag({search:'?qaRocketAscentGlassPrefetch=1&qaRocketAscentGlassPrefetch=1'}),false);
  assert.equal(ascentFlag({search:'?qaRocketAscentGlassPrefetch=0'}),false);
  assert.match(app,/qaRocketAscentGlassPrefetch,/);
  assert.match(app,/rocketAscent: qaRocketAscentGlassPrefetch \? readRocketGameplayAscent\(rocketWorld\) : undefined/);
  assert.match(app,/hasConfirmedPadSeparation/);
});
test('ascent prefetch gate needs confirmed pad separation===true; null/false never invent liftoff',()=>{
  assert.equal(context.readRocketGameplayAscent(null),null);
  assert.equal(context.readRocketGameplayAscent({}),null);
  assert.equal(context.readRocketGameplayAscent({hasConfirmedPadSeparation:()=>false}),false);
  assert.equal(context.readRocketGameplayAscent({hasConfirmedPadSeparation:()=>true}),true);
  assert.equal(ascentGate({}),true);
  assert.equal(ascentGate({ascent:null}),false,'null predicate must not invent liftoff');
  assert.equal(ascentGate({ascent:false}),false);
  assert.equal(ascentGate({ascent:1}),false);
  assert.equal(ascentGate({enabled:false}),false);
  assert.equal(ascentGate({coreReady:false}),false);
  assert.equal(ascentGate({realSceneFrame:false}),false);
  assert.equal(ascentGate({transmissionState:'prepared'}),false);
  assert.equal(ascentGate({transmissionState:'unrequested',ascent:true}),true);
  assert.match(rhi,/requestTransmission\('ascent-prefetch'\)/);
  assert.match(rhi,/frame\.rocketAscent === true/);
  assert.match(rhi,/qaRocketAscentGlassPrefetch && !lazyPrimaryTransmission/);
});
