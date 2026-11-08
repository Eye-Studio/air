import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createAdditiveDofCompositeWGSL} from '../shaders/webgpu/dof-additive-composite.mjs';
const h=await loadRayTransport('glass');
test('additive optical layer preserves canonical frame/CoC/bounds/alpha and changes only the opaque composite policy',()=>{
  const original=h.ray.createRayDofCompositeWGSL(),code=createAdditiveDofCompositeWGSL({h});
  const first=original.indexOf('  var color = original.rgb;'),tail=original.indexOf('  // Layer coverage must never replace');
  assert.equal(code.slice(0,first),original.slice(0,first));assert.ok(code.endsWith(original.slice(tail)));
  assert.match(code,/original.rgb \* \(1.0 - coverage\) \+ nearLayer.rgb \+ farLayer.rgb/);
  assert.doesNotMatch(code,/farLayer.rgb \/|nearLayer.rgb \/|nearCoverage/);
  assert.match(code,/textureDimensions\(backgroundIn\)/);assert.match(code,/vec4f\(color, original.a\)/);
  assert.equal(h.ray.createRayDofCompositeWGSL(),original);assert.equal((code.match(/@compute/g)||[]).length,1);
});
test('additive policy is linear, keeps black black and does not divide sparse light by receiver coverage',()=>{
  const resolve=(source,coverage,near,far)=>source*(1-coverage)+near+far;
  assert.equal(resolve(0,1,0,0),0);assert.equal(resolve(10,0,0,0),10);
  assert.equal(resolve(0,1,.01,.02),.03);
  assert.ok(Math.abs(resolve(3+7,.4,.2+.3,.7+.8)-(resolve(3,.4,.2,.7)+resolve(7,.4,.3,.8)))<1e-14);
});
test('unrecognized composite seams reject instead of mutating canonical policy',()=>{
  const original=h.ray.createRayDofCompositeWGSL();
  for(const source of[original.replace('  var color = original.rgb;',''),original+'  var color = original.rgb;',original.replace('  // Layer coverage must never replace','// changed')])
    assert.throws(()=>createAdditiveDofCompositeWGSL({h:{ray:{createRayDofCompositeWGSL:()=>source}}}),/seam drift/);
  assert.throws(()=>createAdditiveDofCompositeWGSL(),/Canonical/);
});
