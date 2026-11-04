import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';
import {JSDOM} from 'jsdom';
import {prepareCharacterModel} from '../engine/character/prepare-model.mjs';
import {prepareBindSkinData,skinVertices} from '../engine/character/skinning.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const revision='4e7d9b3f311320346f9ab4113f3b30a0049b0d3c';
const baseline=execFileSync('git',['show',revision+':engine/character/skinning.mjs'],{cwd:root,encoding:'utf8'});
const previousSkin=(await import('data:text/javascript;base64,'+Buffer.from(baseline).toString('base64'))).skinVertices;
const dom=new JSDOM(), previous={window:globalThis.window,document:globalThis.document};
globalThis.window=dom.window;globalThis.document=dom.window.document;
dom.window.URL.createObjectURL=()=> 'blob:normal-demand-bench';dom.window.URL.revokeObjectURL=()=>{};
try {
  const b=await readFile(new URL('../assets/character/breathing-idle-mesh.fbx',import.meta.url));
  const model=new FBXLoader().parse(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
  const mesh=prepareCharacterModel(model,1.76);
  const data=prepareBindSkinData(mesh.geometry,mesh.bindMatrix.elements);
  const mixer=new THREE.AnimationMixer(model),clip=model.animations[0];
  mixer.clipAction(clip).reset().play();mixer.setTime(clip.duration*.37);
  model.updateMatrixWorld(true);mesh.skeleton.update();
  const args=[data,mesh.skeleton.boneMatrices,mesh.bindMatrixInverse.elements,mesh.matrixWorld.elements];
  const p=new Float32Array(data.vertexCount*3),n=p.slice(),cp=p.slice(),cn=p.slice(),sp=p.slice(),sn=p.slice();
  const bounds=previousSkin(...args,p,n,undefined,true);
  let headlamp=0;
  for(let i=1;i<data.vertexCount;i++) if(p[i*3+1]>=p[headlamp*3+1]) headlamp=i;
  const options={normalVertex:headlamp};
  const variants={baseline:()=>previousSkin(...args,p,n,undefined,true),
    full:()=>skinVertices(...args,cp,cn,undefined,true),
    headlamp:()=>skinVertices(...args,sp,sn,undefined,true,options)};
  assert.deepEqual(variants.full(),bounds);assert.deepEqual(variants.headlamp(),bounds);
  const words=value=>new Uint32Array(value.buffer,value.byteOffset,value.length);
  assert.deepEqual(words(cp),words(p));assert.deepEqual(words(sp),words(p));assert.deepEqual(words(cn),words(n));
  assert.deepEqual(words(sn).subarray(headlamp*3,headlamp*3+3),words(n).subarray(headlamp*3,headlamp*3+3));
  for(let i=0;i<12;i++) for(const run of Object.values(variants)) run();
  const samples={baseline:[],full:[],headlamp:[]},keys=Object.keys(variants),iterations=8,batches=18;
  for(let i=0;i<batches;i++) {
    const order=[...keys.slice(i%3),...keys.slice(0,i%3)];
    if(i%2) order.reverse();
    for(const key of order) {
      const start=performance.now();for(let j=0;j<iterations;j++) variants[key]();
      samples[key].push((performance.now()-start)/iterations);
    }
  }
  const median=values=>{const s=[...values].sort((a,b)=>a-b);return(s[s.length/2-1]+s[s.length/2])/2;};
  const medians=Object.fromEntries(keys.map(key=>[key,median(samples[key])]));
  console.log(JSON.stringify({scope:'Node CPU helper only; not browser frame/FPS/default admission',
    baselineRevision:revision,baselineSourceSha256:createHash('sha256').update(baseline).digest('hex'),
    vertices:data.vertexCount,headlamp,iterations,batches,allPositionWordsExact:true,fullNormalWordsExact:true,
    headlampNormalExact:true,boundsExact:true,samplesMs:samples,medianMs:medians,
    fullChangePercent:(medians.full/medians.baseline-1)*100,
    headlampChangePercent:(medians.headlamp/medians.baseline-1)*100},null,2));
} finally {
  dom.window.close();
  for(const[key,value]of Object.entries(previous)) {
    if(value===undefined)delete globalThis[key];else globalThis[key]=value;
  }
}
