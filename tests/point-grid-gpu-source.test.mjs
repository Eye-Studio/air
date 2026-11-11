import test from 'node:test';
import assert from 'node:assert/strict';
import {pointGridBoundsWgsl as source} from '../shaders/webgpu/point-grid-bounds.mjs';
test('mix reserve exceeds the declared 64-event signed-height model and intermediate overflow fails closed',()=>{
  const u=2**-23,gamma=64*u/(1-64*u);
  for(const b of [0,2**-126,.1,1,366,12000]){
    assert.ok(b*2**-14+Math.max(1,b)*1024*2**-126>=3*gamma*b+64*2**-126*Math.max(1,3*b)/(1-64*u));
  }
  assert.match(source,/var height=airIvMixRawRange\(airIvMixRawRange\(raw\)\)/);
  assert.match(source,/raw.x < -12000.0\|\|raw.y>12000.0/);
  assert.doesNotMatch(source,/clamp\(height|clamp\(weight/);
});
test('point support unions outside-zero and polynomial output is never silently clamped',()=>{
  assert.match(source,/heightEnvelopeRect\(base,rect,budget\).xy/);
  assert.match(source,/height=airIvHull\(height,vec2f\(0.0\)\);weight=airIvHull\(weight,vec2f\(0.0\)\)/);
  assert.match(source,/quotient.x>=1.0/);assert.match(source,/quotient.y<=0.0/);
  assert.match(source,/return airIvMul\(airIvMul\(t,t\),airIvSub/);
  assert.ok(source.indexOf('!airIvValid(x)||!airIvValid(y)')<source.indexOf('floor(ix.x)'));
});
