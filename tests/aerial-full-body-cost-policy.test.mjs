import test from 'node:test';
import assert from 'node:assert/strict';
import {installFullBodyAerialCostPolicy as install} from '../tools/helpers/aerial-full-body-cost-policy.mjs';
import {chooseAerialField} from '../engine/render/aerial-field-policy.mjs';

test('full-body experiment preserves canonical rejection and requires complete cost proxy',()=>{
  const window={EngineAerialFieldPolicy:{chooseAerialField}},owner=install(window);
  const base={enabled:true,prepared:true,cameraHeight:400,atmosphereThickness:1,
    atmosphereEnabled:true,cloudsEnabled:false,waterEnabled:false,worldRadius:6371000,bodyCoverage:1};
  assert.equal(window.EngineAerialFieldPolicy.chooseAerialField(base),true);
  for(const patch of [{bodyCoverage:.5},{bodyCoverage:63/64},{prepared:false},{waterEnabled:true},{cloudsEnabled:true}])
    assert.equal(window.EngineAerialFieldPolicy.chooseAerialField({...base,...patch}),false);
  assert.throws(()=>window.EngineAerialFieldPolicy.chooseAerialField({...base,bodyCoverage:NaN}));
  assert.deepEqual(owner.receipt(),{kind:'qa-full-body-cost-only',considered:6,admitted:1,rejected:5,
    defaultChanged:false,qualityCertified:false});
});

test('host contract cannot be silently ignored or become asynchronous',()=>{
  assert.throws(()=>install({}));
  const window={EngineAerialFieldPolicy:{chooseAerialField:()=>Promise.resolve(true)}};
  install(window);assert.throws(()=>window.EngineAerialFieldPolicy.chooseAerialField({bodyCoverage:1}));
});
