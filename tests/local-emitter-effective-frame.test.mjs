import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveLocalEmitterFrame as resolve} from '../rhi/local-emitter-effective-frame.mjs';
const on={headlamp:true,lineLights:true},off={headlamp:false,lineLights:false};
function snapshot(effectivePolicy=off,pipelinePolicy=off){return {usable:true,effectivePolicy,pipelinePolicy,requiresHistoryReset:false};}
test('one effective OFF packet withholds source and lens without mutating requested data or arrays',()=>{
  const requested=Object.freeze({playerLightIntensity:2,playerLensIntensity:5,frameAlpha:.2});
  const arrays=new Float32Array([1,2,3]),scene=Object.freeze({lineLightCount:2,lineLightColors:arrays});
  const result=resolve(requested,scene,snapshot());
  assert.equal(result.frame.playerLightIntensity,0);assert.equal(result.frame.playerLensIntensity,0);
  assert.equal(result.frame.lineLightCount,0);assert.equal(result.scene.lineLightCount,0);
  assert.strictEqual(result.scene.lineLightColors,arrays);assert.equal(scene.lineLightCount,2);
  assert.equal(requested.playerLightIntensity,2);assert.notStrictEqual(result.frame,requested);
});
test('ready enabled and partial policies retain requested energy and scene, with an explicit history cut',()=>{
  const requested={playerLightIntensity:2,playerLensIntensity:5},scene={lineLightCount:2};
  const ready=resolve(requested,scene,{...snapshot(on,on),requiresHistoryReset:true});
  assert.equal(ready.frame.playerLightIntensity,2);assert.equal(ready.frame.playerLensIntensity,5);
  assert.strictEqual(ready.scene,scene);assert.equal(ready.frame.frameAlpha,1);assert.equal(ready.frame.resetMotionBlur,true);
  const partial=resolve(requested,scene,snapshot({headlamp:false,lineLights:true},on));
  assert.equal(partial.frame.playerLightIntensity,0);assert.equal(partial.scene.lineLightCount,2);
});
test('pending/invalid policy and malformed uploaded inputs fail before usable frame creation',()=>{
  assert.throws(()=>resolve({},null,{usable:false}),e=>e.code==='AIR_LOCAL_EMITTER_PENDING');
  assert.throws(()=>resolve({playerLightIntensity:1},null,snapshot(on,off)),/Incompatible/);
  assert.throws(()=>resolve({playerLightIntensity:NaN},null,snapshot()));
  assert.throws(()=>resolve({}, {lineLightCount:1.5},snapshot()));
});
