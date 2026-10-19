import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('current RHI construction forwards the original scene signal to bitmap loading',async()=>{
  const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  const marker='sceneTextures = await createWebGPUSceneTextures(device, {';
  assert.equal(source.split(marker).length,2,'exact production texture construction seam');
  const start=source.indexOf(marker),end=source.indexOf('\n    });',start);
  assert.ok(end>start);
  const controller=new AbortController(),device={},textures={};let captured;
  const result=await vm.runInNewContext('(async()=>{let sceneTextures;'+source.slice(start,end+8)+';return sceneTextures;})()',{
    device,signal:controller.signal,groundTextureURL:null,nightTextureURL:null,labTextureURLs:{},
    limitBitmapForTexture:async bitmap=>bitmap,onStage:()=>{},
    createWebGPUSceneTextures:async(actual,options)=>{assert.equal(actual,device);captured=options;return textures;},
  });
  assert.equal(result,textures);assert.equal(captured.signal,controller.signal);
  controller.abort(false);assert.equal(captured.signal.aborted,true);assert.equal(captured.signal.reason,false);
});
