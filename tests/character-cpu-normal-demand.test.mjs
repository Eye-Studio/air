import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';
import {JSDOM} from 'jsdom';
import {prepareCharacterModel} from '../engine/character/prepare-model.mjs';
import {prepareBindSkinData,skinVertices} from '../engine/character/skinning.mjs';

const identity = Float32Array.from([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const words = value => new Uint32Array(value.buffer,value.byteOffset,value.length);

test('one CPU normal reads only its bind attributes, leaves other normal words untouched and preserves exact bounds/positions',() => {
  let reads = 0;
  const n = 9;
  const normal = Float32Array.from({length:n*3},(_,i)=>i%3===1?1:0);
  const data = {vertexCount:n,
    bindPositions:Float32Array.from({length:n*3},(_,i)=>i/7-2),
    bindNormals:new Proxy(normal,{get(target,key) {
      if (/^\d+$/.test(String(key))) reads++;
      return target[key];
    }}),skinIndices:new Uint16Array(n*4),
    skinWeights:Float32Array.from({length:n*4},(_,i)=>i%4===0?1:0)};
  const fullP = new Float32Array(n*3), fullN = fullP.slice();
  const fullBounds = skinVertices(data,identity,identity,identity,fullP,fullN,undefined,true);
  assert.equal(reads,n*3);
  for (const normalVertex of [0,4,8]) {
    reads=0;
    const p=fullP.slice(), norm=fullN.slice(); words(norm).fill(0x7fc12345);
    const bounds=skinVertices(data,identity,identity,identity,p,norm,undefined,true,{normalVertex});
    assert.equal(reads,3);
    assert.deepEqual(words(p),words(fullP)); assert.deepEqual(bounds,fullBounds);
    for (let i=0;i<n*3;i++) assert.equal(words(norm)[i],
      Math.floor(i/3)===normalVertex?words(fullN)[i]:0x7fc12345);
    skinVertices(data,identity,identity,identity,p,norm);
    assert.deepEqual(words(norm),words(fullN),'CPU fallback restores every normal');
  }
  for (const normalVertex of [-1,n,.5,NaN,Infinity,'1',undefined]) {
    if (normalVertex === undefined) continue; // Omitted option retains the full CPU path.
    assert.throws(()=>skinVertices(data,identity,identity,identity,fullP,fullN,undefined,true,{normalVertex}), /CPU normal vertex/);
  }
});

test('authored idle/run/jump preserve every position/bound and the exact headlamp normal with sparse CPU normal demand',() => {
  const previous={window:globalThis.window,document:globalThis.document};
  const dom=new JSDOM(); globalThis.window=dom.window;globalThis.document=dom.window.document;
  dom.window.URL.createObjectURL=()=> 'blob:cpu-normal-test';dom.window.URL.revokeObjectURL=()=>{};
  try {
    const loader=new FBXLoader();
    const roots=['breathing-idle-mesh.fbx','running.fbx','jumping.fbx'].map(file=> {
      const b=readFileSync(new URL('../assets/character/'+file,import.meta.url));
      return loader.parse(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
    });
    const root=roots[0], mesh=prepareCharacterModel(root,1.76);
    const data=prepareBindSkinData(mesh.geometry,mesh.bindMatrix.elements);
    const p=new Float32Array(data.vertexCount*3), norm=p.slice(), sparseP=p.slice(), sparseN=p.slice();
    root.updateMatrixWorld(true);mesh.skeleton.update();
    skinVertices(data,mesh.skeleton.boneMatrices,mesh.bindMatrixInverse.elements,mesh.matrixWorld.elements,p,norm);
    let headlamp=0;
    for(let i=1;i<data.vertexCount;i++) if(p[i*3+1]>=p[headlamp*3+1]) headlamp=i;
    const mixer=new THREE.AnimationMixer(root);
    for(const source of roots) {
      mixer.stopAllAction();
      const clip=source.animations[0];mixer.clipAction(clip).reset().play();
      for(const phase of [0,.17,.51,.83]) {
        mixer.setTime(clip.duration*phase);root.updateMatrixWorld(true);mesh.skeleton.update();
        const args=[data,mesh.skeleton.boneMatrices,mesh.bindMatrixInverse.elements,mesh.matrixWorld.elements];
        const bounds=skinVertices(...args,p,norm,undefined,true);
        words(sparseN).fill(0x7fc12345);
        const sparseBounds=skinVertices(...args,sparseP,sparseN,undefined,true,{normalVertex:headlamp});
        assert.deepEqual(words(sparseP),words(p));assert.deepEqual(sparseBounds,bounds);
        for(let i=0;i<sparseN.length;i++) assert.equal(words(sparseN)[i],
          Math.floor(i/3)===headlamp?words(norm)[i]:0x7fc12345);
      }
    }
  } finally {
    dom.window.close();
    for(const [key,value] of Object.entries(previous)) {
      if(value===undefined) delete globalThis[key]; else globalThis[key]=value;
    }
  }
});
