import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {pointCoordinateBoundsWgsl} from '../shaders/webgpu/point-coordinate-bounds.mjs';
import {canonicalPointCoordinateBoundsWgsl,useCanonicalPointCoordinateBounds} from '../shaders/webgpu/canonical-point-coordinate-bounds.mjs';
const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const range=window.EngineWgslModuleSelector.functionRange;
test('module and assembled source share one canonical policy without altering helpers',()=>{
  const source='// prefix\n'+pointCoordinateBoundsWgsl+'\nfn unrelated()->f32{return 3.0;}';
  const actual=useCanonicalPointCoordinateBounds(source,range);
  assert.equal(actual,'// prefix\n'+canonicalPointCoordinateBoundsWgsl+'\nfn unrelated()->f32{return 3.0;}');
  for(const name of ['airIvPointAtan','airIvFinitePointAngle','airIvPointSquare','unrelated'])
    assert.equal(range(actual,name).text,range(source,name).text);
});
test('repeated policies, selector drift and angle graph drift reject',()=>{
  assert.throws(()=>useCanonicalPointCoordinateBounds(canonicalPointCoordinateBoundsWgsl,range));
  assert.throws(()=>useCanonicalPointCoordinateBounds(pointCoordinateBoundsWgsl,()=>({start:0,end:3,text:'bad'})),/selector drift/);
  assert.throws(()=>useCanonicalPointCoordinateBounds(pointCoordinateBoundsWgsl.replace('let longitude=airIvFinitePointAngle(x,h);','let longitude=vec2f(0.0);'),range),/graph changed/);
  assert.throws(()=>useCanonicalPointCoordinateBounds(null,range),TypeError);
});
