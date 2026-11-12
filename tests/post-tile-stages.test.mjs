import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {splitPostTileStages} from '../shaders/webgpu/post-tile-stages.mjs';

test('post tile candidates remove sibling kernel and preserve every live function byte-exactly',()=>{
  const window={};const context=vm.createContext({window});
  for(const file of ['wgsl-module-selector.js','post.js'])
    vm.runInContext(readFileSync(new URL('../shaders/webgpu/'+file,import.meta.url),'utf8'),context);
  const selector=window.EngineWgslModuleSelector;
  const source=window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL();
  const modules=splitPostTileStages(source,selector);
  for(const [entry,selected] of Object.entries(modules)){
    assert.ok(selected.length<source.length);
    for(const match of selector.maskStageComments(selected).matchAll(/\bfn\s+(\w+)\s*\(/g))
      assert.equal(selector.functionRange(selected,match[1]).text,selector.functionRange(source,match[1]).text);
    assert.equal((selected.match(/@compute/g)||[]).length,1);
    assert.ok(selected.includes('struct PostUniforms'));
    assert.ok(selected.includes('fn '+entry));
  }
});
