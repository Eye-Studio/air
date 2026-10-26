import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

test('shared line-light analytic path honors global enable and skips only exactly zero visibility',()=>{
  const context=vm.createContext({window:{}});
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-line-lights.js',import.meta.url),'utf8'),context);
  const source=context.window.EngineShaderChunks.webgpuRay.createRayLineLightShadingWGSL();
  const fn=source.slice(source.indexOf('fn lineLightIrradiance('),source.indexOf('fn shadeLineLights('));
  assert.match(fn,/if \(allowShadows > 0\.5 && u\.flags0\.y >= 0\.5\)/);
  assert.equal((fn.match(/if \(visibility > 0\.0\)/g)||[]).length,2);
  assert.doesNotMatch(fn,/visibility\s*>\s*(?:0\.0*[1-9]|1e-)/);
  assert.ok(fn.indexOf('sphereLineLightVisibilityAnalytic(')<fn.indexOf('boxLineLightVisibilityAnalytic('));
  assert.ok(fn.indexOf('boxLineLightVisibilityAnalytic(')<fn.indexOf('characterLineLightVisibilityAnalytic('));
});
