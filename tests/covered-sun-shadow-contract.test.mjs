import test from 'node:test';
import assert from 'node:assert/strict';
import {createCoveredStaticSunShadowLookupWGSL,createStaticSunShadowLookupWGSL} from '../shaders/webgpu/static-sun-shadow.mjs';

test('covered lookup preserves existing surface helper and adds no bindings',()=>{
  const old=createStaticSunShadowLookupWGSL(),source=createCoveredStaticSunShadowLookupWGSL();
  assert.ok(source.startsWith(old));assert.doesNotMatch(source,/@group|@binding/);
  assert.match(source,/return vec2f\(1\.0,value\)/);
});
test('incomplete caster domain, borders and invalid depth remain explicitly unknown',()=>{
  const source=createCoveredStaticSunShadowLookupWGSL().slice(createStaticSunShadowLookupWGSL().length);
  assert.match(source,/if\(!completeCasterDomain\)\{return unknown;\}/);
  assert.match(source,/let unknown=vec2f\(0\.0,1\.0\)/);
  assert.match(source,/base\+vec2i\(1\)>=vec2i\(size\)/);
  assert.match(source,/depth>=0\.0&&depth<=1\.0/);
  assert.match(source,/biasMeters<0\.0/);
  assert.doesNotMatch(source,/epsilon/);
});
