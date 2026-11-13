import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

function setup() {
  const writes=[],fills=[];let failLegacy=0,owner;
  const TrackedF32=new Proxy(Float32Array,{construct(Type,args){
    const array=Reflect.construct(Type,args),fill=array.fill;
    Object.defineProperty(array,'fill',{value(...args){fills.push(array.length);return fill.apply(array,args);}});
    return array;
  }});
  const scope=vm.createContext({window:{},Float32Array:TrackedF32,Float64Array,Uint32Array,Uint16Array,
    GPUBufferUsage:{STORAGE:128,COPY_DST:8}});
  for(const path of ['engine/character/ray-lod.js','engine/terrain/gpu-packet.js','engine/water/gpu-packet.js',
    'rhi/webgpu-scene-buffers.js'])vm.runInContext(readFileSync(
      path==='rhi/webgpu-scene-buffers.js'&&process.env.AIR_SCENE_BUFFERS_SOURCE
        ?process.env.AIR_SCENE_BUFFERS_SOURCE:new URL('../'+path,import.meta.url),'utf8'),scope);
  const device={createBuffer:desc=>({...desc,destroy(){}}),queue:{writeBuffer(buffer,offset,data){
    const failed=owner&&buffer===owner.characterBuffer&&offset===0&&failLegacy>0;
    writes.push({buffer,offset,data:data.slice(),failed});
    if(failed){failLegacy--;throw Error('partial character write failure');}
  }}};
  owner=scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,{maxSpheres:1});
  const prefix=owner.getCharacterShadowRefitOutput().outputBaseFloats;
  return {owner,writes,fills,prefix,triFloats:scope.window.EngineCharacterRayLod.MAX_TRIS*16,
    legacy:()=>writes.filter(w=>w.buffer===owner.characterBuffer&&w.offset===0),
    bvh:()=>writes.filter(w=>w.buffer===owner.characterBuffer&&w.offset===prefix*4),
    fillCount:()=>fills.filter(n=>n===prefix).length,
    failNext(){failLegacy++;}};
}
const empty=()=>({sphereCount:0});
const active=()=>({sphereCount:0,characterTris:{triCount:1,data:Float32Array.from({length:16},(_,i)=>i+1)},
  characterShadowCapsules:{count:1,data:Float32Array.from({length:8},(_,i)=>i+101)}});
const bvh=()=>({triCount:1,nodeCount:1,triangleOffset:8,data:new Float32Array(24).fill(7)});

test('initial and repeatedly absent characters do no prefix fill or write',()=>{
  const f=setup();try{
    const frame={};for(let i=0;i<5;i++)f.owner.setScene(frame,empty());
    assert.equal(f.legacy().length,0);assert.equal(f.fillCount(),0);
    assert.equal(frame.characterTriCount,0);assert.equal(frame.characterCapsuleCount,0);
    assert.equal(frame.characterCapsuleOffset,f.triFloats);
  }finally{f.owner.dispose();}
});
test('active data always uploads exact zero-padded bytes, including same-object mutation',()=>{
  const f=setup();try{
    const scene=active(),frame={};
    f.owner.setScene(frame,scene);f.owner.setScene(frame,scene);
    scene.characterTris.data[0]=999;scene.characterShadowCapsules.data[0]=555;
    f.owner.setScene(frame,scene);
    assert.equal(f.legacy().length,3);assert.equal(f.fillCount(),3);
    const expected=new Float32Array(f.prefix);
    expected.set(scene.characterTris.data);expected.set(scene.characterShadowCapsules.data,f.triFloats);
    assert.deepEqual(f.legacy().at(-1).data,expected);
    assert.equal(f.legacy()[0].data[0],1);assert.equal(f.legacy()[2].data[0],999);
  }finally{f.owner.dispose();}
});
test('populated-to-empty clears the whole legacy prefix once, then remains idle',()=>{
  const f=setup();try{
    f.owner.setScene({},active());f.owner.setScene({},empty());f.owner.setScene({},empty());
    assert.equal(f.legacy().length,2);assert.equal(f.fillCount(),2);
    assert.ok(f.legacy()[1].data.every(v=>v===0));
    f.owner.setScene({},active());f.owner.setScene({},empty());assert.equal(f.legacy().length,4);
  }finally{f.owner.dispose();}
});
test('throwing active and clear uploads leave a mandatory clear on empty retry',()=>{
  const f=setup();try{
    f.failNext();assert.throws(()=>f.owner.setScene({},active()),/partial/);
    f.failNext();assert.throws(()=>f.owner.setScene({},empty()),/partial/);
    f.owner.setScene({},empty());f.owner.setScene({},empty());
    assert.equal(f.legacy().length,3);assert.deepEqual(f.legacy().map(w=>w.failed),[true,true,false]);
    assert.ok(f.legacy().at(-1).data.every(v=>v===0));
  }finally{f.owner.dispose();}
});
test('CPU full BVH remains separate and uploads each scene; GPU plans retain negative-count ABI',()=>{
  const f=setup();try{
    const packet=bvh(),scene={...empty(),characterShadowBvh:packet},frame={};
    f.owner.setScene(frame,scene);packet.data[0]=9;f.owner.setScene(frame,scene);
    assert.equal(f.legacy().length,0);assert.equal(f.fillCount(),0);assert.equal(f.bvh().length,2);
    assert.equal(f.bvh()[1].data[0],9);assert.equal(frame.characterCapsuleCount,-1);
    assert.equal(frame.characterCapsuleOffset,f.prefix+8);
    const plan={triCount:2,nodeCount:3,triangleOffset:24};
    f.owner.setScene(frame,empty(),plan);
    assert.equal(frame.characterCapsuleCount,-3);assert.equal(frame.characterCapsuleOffset,f.prefix+24);
    assert.equal(f.legacy().length,0);assert.equal(f.bvh().length,2);
    assert.throws(()=>f.owner.setScene({},scene,plan),/mutually exclusive/);
    assert.throws(()=>f.owner.setScene({},empty(),{...plan,nodeCount:4}),/capacity/);
    f.owner.setScene({},active());
    f.owner.setScene(frame,empty(),plan);assert.ok(f.legacy().at(-1).data.every(v=>v===0));
    const n=f.legacy().length;f.owner.setScene(frame,empty(),plan);assert.equal(f.legacy().length,n);
  }finally{f.owner.dispose();}
});


