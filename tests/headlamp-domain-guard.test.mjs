import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('headlamp clamps the radial lens coordinate before its fractional power',()=>{
  const context=vm.createContext({window:{}});
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-shading.js',import.meta.url),'utf8'),context);
  const shading=context.window.EngineShaderChunks.webgpuRay.createRayShadingWGSL();
  const profile=shading.slice(shading.indexOf('fn headlampSpotFactor('),shading.indexOf('fn shadeInternal('));
  assert.match(profile,/let edgeT = clamp\(\(cosAngle - cosOuter\) \/ max\(1.0 - cosOuter, 1e-4\), 0.0, 1.0\);/);
  assert.match(profile,/let radialT = 1.0 - edgeT;/);
  assert.match(profile,/0.68 \+ 0.32 \* pow\(radialT, 1.12\)/);
});

test('valid float32 normalized beams can overshoot one; bounded lens input stays real',()=>{
  const f=Math.fround;
  const dot=(a,b)=>f(f(f(a[0]*b[0])+f(a[1]*b[1]))+f(a[2]*b[2]));
  const normalize=v=>{const length=f(Math.sqrt(dot(v,v)));return v.map(x=>f(x/length));};
  let overshoots=0;
  for(let i=0;i<4096;i++){
    const z=2*(i+.5)/4096-1,angle=i*Math.PI*(3-Math.sqrt(5)),r=Math.sqrt(1-z*z);
    const direction=[r*Math.cos(angle),r*Math.sin(angle),z];
    const beam=direction.map(f),position=direction.map(value=>f(value*14));
    const cosine=dot(normalize(beam),normalize(position));
    const edge=f(f(cosine-f(.75))/f(.25));
    const oldRadial=f(1-edge),radial=f(1-Math.min(1,Math.max(0,edge)));
    if(cosine>1){overshoots++;assert.ok(Number.isNaN(Math.pow(oldRadial,1.12)));}
    assert.ok(radial>=0&&radial<=1);
    assert.ok(Number.isFinite(Math.pow(radial,1.12)));
  }
  assert.ok(overshoots>0,'counterexample must exercise float32 normalization error');
});
