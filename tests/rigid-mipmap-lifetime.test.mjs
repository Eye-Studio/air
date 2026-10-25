import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
test('closing during mip pipeline compilation cannot resume encoding into destroyed resources',async()=>{
  const window={};let finish,closed=false,encodes=0,submits=0;
  const device={createShaderModule:()=>({}),createBindGroupLayout:()=>({}),createPipelineLayout:()=>({}),
    createSampler:()=>({}),createRenderPipelineAsync:()=>new Promise(resolve=>{finish=resolve;}),
    createCommandEncoder(){encodes++;throw Error('must not encode after close');},queue:{submit(){submits++;}}};
  const context={window,GPUShaderStage:{FRAGMENT:2}};
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/mipmap.js',import.meta.url),'utf8'),context);
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-textures.js',import.meta.url),'utf8'),context);
  const job=window.EngineWebGPUTextures.generateMipChains(device,[{mipLevelCount:2,width:2,height:2,texture:{}}],
    'rgba8unorm-srgb',{checkOpen(){if(closed)throw Error('closed mip owner');}});
  closed=true;finish({});await assert.rejects(job,/closed mip owner/);
  assert.equal(encodes,0);assert.equal(submits,0);
});
