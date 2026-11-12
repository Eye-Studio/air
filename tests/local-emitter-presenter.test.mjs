import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const window={};vm.runInNewContext(readFileSync(new URL('../env/browser/presenter.js',import.meta.url),'utf8'),{window});
test('one admitted effective frame and source scene are shared by both stereo eyes',()=>{
  const requested={playerLightIntensity:2,playerLensIntensity:2},scene={lineLightCount:2};
  let begins=0,effective,views=0;const seen=[];
  const rhi={localEmitterDemandEnabled:true,beginFrame(frame,input){
    begins++;assert.strictEqual(frame,requested);assert.strictEqual(input,scene);
    effective={...frame,playerLightIntensity:0,playerLensIntensity:0};return effective;
  },setScene(s){assert.strictEqual(s,scene);},drawView(){views++;},finishView(){},endFrame(){},
  drawRigidSurfaces(){}};
  const packet={render:{baseFrame:requested,scene,views:[{viewId:'left'},{viewId:'right'}],
    rigidDraw:{createForView(_view,frame){seen.push(frame);return [];}}}};
  window.EnginePresenter.presentFrame(rhi,packet,{enableStereo:true});
  assert.equal(begins,1);assert.equal(views,2);assert.ok(seen.every(f=>f===effective));
  assert.equal(requested.playerLightIntensity,2);assert.equal(requested.playerLensIntensity,2);
});
test('pending admission aborts before scene/views/submission rather than inventing a submitted frame',()=>{
  let aborted=0;const error=Object.assign(Error('pending'),{code:'AIR_LOCAL_EMITTER_PENDING'});
  const rhi={localEmitterDemandEnabled:true,beginFrame(){throw error;},abortFrame(){aborted++;},
    setScene(){assert.fail('upload');},drawView(){assert.fail('draw');},endFrame(){assert.fail('submit');}};
  assert.throws(()=>window.EnginePresenter.presentFrame(rhi,{render:{baseFrame:{},scene:{},views:[{}]}}),e=>e===error);
  assert.equal(aborted,1);
});
