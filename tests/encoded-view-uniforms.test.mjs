import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const start=source.indexOf('      getEncodedViewUniforms() {');
const end=source.indexOf('\n      },\n      getPrimaryHitSnapshot()',start);
assert.ok(start>=0&&end>start);
const getter=new Function('disposed','uniformData',source.slice(source.indexOf('{',start)+1,end));

test('diagnostic getter does not require GPU work, returns null before a view or after disposal',()=>{
  const data=new Float32Array(128);assert.equal(getter(false,data),null);
  data[0]=512;data[1]=320;
  assert.equal(getter(true,new Proxy(data,{get(){throw Error('Disposed staging must not be read');}})),null);
  assert.equal(getter(false,data).wordCount,128);
});

test('CPU bit snapshot preserves signed zero, nonfinite payloads and independent ownership through JSON',()=>{
  const data=new Float32Array(128),bits=new Uint32Array(data.buffer);
  data[0]=512;data[1]=320;bits[4]=0x80000000;bits[5]=0x7fc01234;bits[6]=0x7f800000;
  const snapshot=getter(false,data),json=JSON.parse(JSON.stringify(snapshot));
  assert.equal(json.format,'cpu-f32-u32/v1');assert.match(json.scope,/not GPU completion/);
  assert.deepEqual(json.words,Array.from(bits));
  snapshot.words[0]=0;assert.equal(data[0],512);
  bits.fill(0);assert.equal(json.words[4],0x80000000);assert.equal(json.words[5],0x7fc01234);
});

test('submitted primary frame owns exact staged uniform words, not the live getter',()=>{
  const rhi=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
  assert.match(rhi,/primaryFrameUniform = Object\.freeze\(\{[\s\S]*?words: Array\.from\(new Uint32Array\(uniformData/);
  assert.match(rhi,/encodedViewUniforms: primaryFrameUniform/);
  assert.match(rhi,/reliefProfile: status \? Object\.freeze/);
  assert.doesNotMatch(rhi,/getPrimaryHitSnapshot\(\)[\s\S]{0,400}getEncodedViewUniforms/);
});

test('getter exposes the real uniform writer output, including effective solver and shadow mode',()=>{
  const context={window:{}};
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-uniforms.js',import.meta.url),'utf8'),context);
  const data=new Float32Array(128),zero={x:0,y:0,z:0},color={r:1,g:1,b:1};let uploaded;
  const frame=new Proxy({fov:70,shadowMethod:3,renderSolverMode:1,gravityBodyRadius:6371000,
    lightColor:color,playerLightColor:color,atmosphereColor:color,playerLightPos:zero,sunDir:zero},
    {get:(target,key)=>key in target?target[key]:0});
  context.window.EngineWebGPUUniforms.writeWebGPUUniforms({device:{queue:{writeBuffer(_buffer,_offset,values){
    uploaded=new Uint32Array(values.buffer.slice(values.byteOffset,values.byteOffset+values.byteLength));
  }}},buffer:{},uniformData:data,frame,terrainTileUniform:[0,0,0,0],
    view:{resolutionWidth:960,resolutionHeight:540,eyeOffsetX:0,camPos:zero,bodyCenter:zero,camYaw:0,camPitch:0},
    viewCameraBasis:()=>({forward:{x:0,y:0,z:1},right:{x:1,y:0,z:0},up:{x:0,y:1,z:0}})});
  const snapshot=getter(false,data);assert.deepEqual(snapshot.words,Array.from(uploaded));
  const decoded=new Float32Array(new Uint32Array(snapshot.words).buffer);
  assert.equal(decoded[0],960);assert.equal(decoded[1],540);assert.equal(decoded[7],70);
  assert.equal(decoded[14],3);assert.equal(decoded[63],1);
});
