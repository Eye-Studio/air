import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createFrameUniformReadProjection as create} from '../engine/render/frame-uniform-read-projection.mjs';

const context=vm.createContext({window:{}});
vm.runInContext(readFileSync('shaders/webgpu/wgsl-module-selector.js','utf8'),context);
const selector=context.window.EngineWgslModuleSelector;
const header='struct FrameUniforms {a:vec4f,b:vec4f,}\n@group(0) @binding(0) var<uniform> u:FrameUniforms;\n';
const build=(body,root='main')=>({source:header+body,roots:[root]});

test('transitive reads project lanes and retain whole-vector/dynamic-index reads',()=>{
  const p=create([build('fn helper()->f32{return u.b.w;} fn main()->f32{return helper()+u.a.y;} fn unused()->f32{return u.a.x;}')],selector);
  assert.deepEqual(p.words,[1,7]);assert.ok(Object.isFrozen(p.words));
  assert.deepEqual(create([build('fn main()->vec4f{return u.b;}')],selector).words,[4,5,6,7]);
  assert.deepEqual(create([build('fn main(i:u32)->f32{return u.a[i];}')],selector).words,[0,1,2,3]);
  assert.deepEqual(create([build('fn main()->vec2f{return u.b.rg;}')],selector).words,[4,5]);
});

test('stage union and raw packing preserve signed zero and NaN bits without aliases',()=>{
  const p=create([build('fn main()->f32{return u.a.x;}'),build('fn main()->f32{return u.b.z;}')],selector);
  const words=new Uint32Array(8);words[0]=0x80000000;words[6]=0x7fc00001;
  const packed=p.pack(new Float32Array(words.buffer));assert.deepEqual([...packed],[0x80000000,0x7fc00001]);
  words[0]=0;assert.equal(packed[0],0x80000000);
  assert.throws(()=>p.pack(new Float32Array(4)),/Exact packed/);
});

test('unknown layouts, aliases and accesses fail closed',()=>{
  for(const body of ['fn main()->FrameUniforms{return u;}','fn main()->f32{return u.unknown.x;}',
    'fn main()->f32{return u.a.invalid;}'])assert.throws(()=>create([build(body)],selector));
  assert.throws(()=>create([{source:header.replace('a:vec4f','a:vec3f')+'fn main()->f32{return u.b.x;}',roots:['main']}],selector),/vec4f/);
  assert.throws(()=>create([build('fn main()->f32{return 1.0;}')],selector),/No frame reads/);
  assert.throws(()=>create([build('fn main()->f32{return u.a.x;}'),
    {source:header.replace('a:vec4f','c:vec4f')+'fn main()->f32{return u.b.x;}',roots:['main']}],selector),/differs/);
});

test('scalar barycentric shadows do not hide global reads or out-of-scope aliases',()=>{
  assert.deepEqual(create([build('fn main()->f32{let x=u.a.y;{let u=1.0;let y=u+1.0;}return u.b.w+x;}')],selector).words,[1,7]);
  assert.throws(()=>create([build('fn main()->FrameUniforms{{let u=1.0;let x=u;}return u;}')],selector),/aliases/);
  assert.throws(()=>create([build('fn main()->f32{let u=u.a.x;return u;}')],selector),/initializer/);
  assert.throws(()=>create([build('fn main()->f32{let u=vec2f(1.0);return u.x;}')],selector),/shadow/);
  assert.throws(()=>create([build('fn consume(frame:FrameUniforms)->f32{return frame.b.w;} fn main()->f32{let x=u.a.y;for(var u=0;u<1;u=u+1){}return x+consume(u);}')],selector),/Loop-initializer/);
});
