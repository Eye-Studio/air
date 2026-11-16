import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createExactTerrainRootKeyCapture} from '../engine/render/exact-terrain-root-key.mjs';
import {createExactTerrainRootProjection} from '../engine/render/exact-terrain-root-projection.mjs';

const vmContext=vm.createContext({window:{}});
vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),vmContext);
const source=`struct FrameUniforms {ray:vec4f,source:vec4f,light:vec4f,phase:vec4f,}
@group(0) @binding(0) var<uniform> u:FrameUniforms;
fn proScreenUv()->vec2f{return u.ray.xy+u.phase.xy;}
fn proCameraRay()->vec3f{return u.ray.xyz;}
fn intersectGlobalReliefDistance()->f32{return u.source.x+u.source.y;}`;
const projection=createExactTerrainRootProjection(source,vmContext.window.EngineWgslModuleSelector);
function context(){return {source:{},sourceGeneration:2**24+1,shaderBank:{},view:{},width:4,height:2,viewport:[0,0,4,2],eye:0,
  uniforms:new Float32Array(16),sourceFrames:new Float32Array([10,20]),sourceKey:new Uint8Array([1,2]),rayKey:new Uint8Array([3]),samplePhase:new Uint8Array([0])};}
const copy=k=>({...k,viewport:k.viewport.slice(),uniforms:k.uniforms.slice(),sourceFrames:k.sourceFrames.slice(),sourceKey:k.sourceKey.slice(),rayKey:k.rayKey.slice(),samplePhase:k.samplePhase.slice()});

test('small key API owns private bytes and frozen metadata; measurements contain no pixel arrays',()=>{
  const keys=createExactTerrainRootKeyCapture({projection}),a=context(),original=copy(a),measured=keys.measure(a),key=keys.capture(a);
  assert.deepEqual(Object.keys(measured),['count','bytes']);assert.equal(measured.count,8);
  assert.equal(measured.bytes,36+projection.words.length*4+8+2+1+1);
  assert.ok(Object.isFrozen(key)&&Object.isFrozen(key.viewport)&&Object.isFrozen(keys.projection.words));
  assert.equal(key.sourceGeneration,2**24+1);assert.equal(key.source,a.source);assert.equal(key.view,a.view);
  a.sourceFrames[0]=99;a.sourceKey[0]=99;a.rayKey[0]=99;a.samplePhase[0]=99;a.uniforms[0]=99;a.viewport[0]=1;
  assert.equal(keys.equals(key,keys.capture(original)),true);
  const packed=keys.projectedWords(key);packed.fill(77);assert.ok(keys.projectedWords(key).every(x=>x===0));
  assert.equal(key.frame,undefined);assert.equal(key.sourceFrames,undefined);assert.equal(key.sourceKey,undefined);
});

test('exact bank/source/generation/view-slot/viewport/eye/phase/physical frame and ray identity changes differ',()=>{
  const keys=createExactTerrainRootKeyCapture({projection}),base=context(),key=keys.capture(base);
  for(const edit of [k=>k.source={},k=>k.sourceGeneration--,k=>k.shaderBank={},k=>k.view={},k=>k.eye=1,
    k=>k.width=5,k=>k.height=3,k=>k.viewport[2]=3,k=>k.uniforms[0]=1,k=>k.uniforms[12]=1,
    k=>k.sourceFrames[0]=11,k=>k.sourceKey[0]++,k=>k.rayKey[0]++,k=>k.samplePhase[0]++]){
    const changed=copy(base);edit(changed);assert.equal(keys.equals(key,keys.capture(changed)),false);
  }
  const sun=copy(base);sun.uniforms[8]=123;sun.uniforms[9]=456;assert.equal(keys.equals(key,keys.capture(sun)),true);
  assert.equal(keys.equals(key,{}),false);assert.equal(keys.equals(null,key),false);
  const other=createExactTerrainRootKeyCapture({projection});assert.equal(keys.equals(key,other.capture(base)),false);
  assert.throws(()=>keys.projectedWords({}),/known captured key/);
});

test('signed F32 bits, subviews and physical source frames are preserved without coercion or NaN equality',()=>{
  const keys=createExactTerrainRootKeyCapture({projection}),a=context(),key=keys.capture(a);
  const negative=copy(a);negative.uniforms[0]=-0;assert.equal(keys.equals(key,keys.capture(negative)),false);
  const zeroFrame=copy(a);zeroFrame.sourceFrames[0]=0;const plus=keys.capture(zeroFrame);zeroFrame.sourceFrames[0]=-0;
  assert.equal(keys.equals(plus,keys.capture(zeroFrame)),false);
  const subview=copy(a),backing=new Float32Array(32);subview.uniforms=backing.subarray(8,24);
  assert.equal(keys.equals(key,keys.capture(subview)),true);
  for(const edit of [k=>k.uniforms[0]=NaN,k=>k.uniforms[8]=Infinity,k=>k.sourceFrames[0]=NaN,
    k=>k.uniforms=Array(16).fill(0),k=>k.uniforms=new Float64Array(16),k=>k.sourceFrames=new Float64Array([10,20]),
    k=>k.uniforms=new Float32Array(new SharedArrayBuffer(64)),k=>k.sourceFrames=new Float32Array(new SharedArrayBuffer(8)),
    k=>k.rayKey=new Uint8Array(new SharedArrayBuffer(1))]){
    const bad=copy(a);edit(bad);assert.throws(()=>keys.measure(bad));assert.throws(()=>keys.capture(bad));
  }
});

test('projection and malformed identity metadata fail before packing; pure measure is allocation/admission planning only',()=>{
  let packs=0;const keys=createExactTerrainRootKeyCapture({projection:{...projection,pack(u){packs++;return projection.pack(u);}}});
  const base=context();keys.measure(base);assert.equal(packs,0);keys.capture(base);assert.equal(packs,1);
  for(const edit of [k=>k.source=null,k=>k.shaderBank='bank',k=>k.view=1,k=>k.sourceGeneration=1.5,k=>k.sourceGeneration=NaN,
    k=>k.eye=-0,k=>k.width=4097,k=>k.viewport=[0,,4,2],k=>k.viewport=[0,0,5,2],k=>k.samplePhase=new Uint8Array(0),
    k=>k.sourceKey=new Uint8Array(4097),k=>k.sourceFrames=new Float32Array(257)]){
    const bad=copy(base);edit(bad);assert.throws(()=>keys.capture(bad));
  }
  assert.equal(packs,1);
  assert.throws(()=>createExactTerrainRootKeyCapture({projection:{...projection,words:[1,1]}}),/unique/);
  const fake=createExactTerrainRootKeyCapture({projection:{...projection,pack(){return new Uint32Array(projection.words.length).fill(99);}}});
  assert.throws(()=>fake.capture(base),/preserve exact/);
});
