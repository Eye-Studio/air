import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {restoreStarHashHistory} from './helpers/star-hash-history.mjs';
const context={window:{}};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-stars.js',import.meta.url),'utf8'),context);
const source=context.window.EngineShaderChunks.webgpuRay.createRayStarsWGSL();
test('only the exact reviewed hash can be projected back into old source receipts',()=>{
  for(const format of [value=>value,value=>value.replace(/\s+/g,'')]){
    const restored=restoreStarHashHistory(format(source));
    assert.ok(restored.includes(format('return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453123);')));
    assert.ok(restored.endsWith(format(source.slice(source.indexOf('fn rotateY(')))));
    for(const bad of [source+source,source.replace('0x85ebca6bu','0x85ebca6au'),source.replace('h >> 8u','h >> 7u')])
      assert.throws(()=>restoreStarHashHistory(format(bad)),/exact reviewed integer star hash/);
  }
});
