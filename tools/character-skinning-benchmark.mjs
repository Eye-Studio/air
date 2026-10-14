import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { JSDOM } from 'jsdom';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { prepareCharacterModel } from '../engine/character/prepare-model.mjs';
import { prepareBindSkinData, skinVertices } from '../engine/character/skinning.mjs';
import { skinVertices as original } from './fixtures/character-skinning-6c125ce.mjs';

const dom = new JSDOM();
globalThis.window = dom.window;
globalThis.document = dom.window.document;
window.URL.createObjectURL = () => 'blob:offline-texture';
window.URL.revokeObjectURL = () => {};
const loader = new FBXLoader();
const roots = ['breathing-idle-mesh.fbx','running.fbx','jumping.fbx'].map(file => {
  const bytes = readFileSync(new URL(`../assets/character/${file}`,import.meta.url));
  return loader.parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
});
const mesh = prepareCharacterModel(roots[0],1.76);
const data = prepareBindSkinData(mesh.geometry,mesh.bindMatrix.elements);
const mixer = new THREE.AnimationMixer(roots[0]);
const frames = roots.map((root,i) => {
  mixer.stopAllAction();
  mixer.clipAction(root.animations[0]).play();
  mixer.setTime(root.animations[0].duration*0.37);
  roots[0].updateMatrixWorld(true); mesh.skeleton.update();
  return { name:['idle','run','jump'][i], bones:mesh.skeleton.boneMatrices.slice(),
    inverse:mesh.bindMatrixInverse.elements.slice(), world:mesh.matrixWorld.elements.slice() };
});
const outputs = { original:[new Float32Array(data.vertexCount*3),new Float32Array(data.vertexCount*3)],
  candidate:[new Float32Array(data.vertexCount*3),new Float32Array(data.vertexCount*3)] };
const timings = { original:[], candidate:[] };
for(let i=-80;i<240;i++) {
  const frame=frames[(i+80)%frames.length];
  const order=i%2?['candidate','original']:['original','candidate'];
  for(const name of order) {
    const start=performance.now();
    (name==='original'?original:skinVertices)(data,frame.bones,frame.inverse,frame.world,...outputs[name]);
    if(i>=0)timings[name].push(performance.now()-start);
  }
  for(let j=0;j<2;j++) {
    const a=new Uint32Array(outputs.original[j].buffer), b=new Uint32Array(outputs.candidate[j].buffer);
    for(let k=0;k<a.length;k++)if(a[k]!==b[k])throw new Error(`Output mismatch ${frame.name}/${j}/${k}`);
  }
}
const stats=values=>{values.sort((a,b)=>a-b);return {medianMs:values[120],p95Ms:values[228]};};
console.log(JSON.stringify({scope:'Node CPU skinning only; not browser/game FPS',
  vertices:data.vertexCount,poses:frames.map(f=>f.name),iterations:240,
  original:stats(timings.original),candidate:stats(timings.candidate),bitExact:true},null,2));
