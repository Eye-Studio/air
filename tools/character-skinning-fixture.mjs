import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { skinVertices } from '../engine/character/skinning.mjs';

// Expected output comes from the independent production CPU implementation,
// not a second interpretation of the candidate's packed ABI.
export async function buildCharacterSkinningFixture(candidateRoot, mode = 'identity') {
  if (!['identity', 'threshold', 'normal-overflow', 'active-bone'].includes(mode)) throw new Error('Unknown fixture mode');
  const { packCharacterGpuSkinStatic, packCharacterGpuSkinFrame } = await import(
    pathToFileURL(resolve(candidateRoot, 'engine/character/gpu-skinning-packet.mjs')).href);
  const identity = () => new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  const data = { vertexCount: 2,
    bindPositions: new Float32Array(mode === 'normal-overflow' ? [0,0,0,0,0,0] : [.25,.5,.75,-1,2,-3]),
    bindNormals: new Float32Array([1,0,0,0,1,0]),
    skinIndices: new Uint16Array([0,0,0,0,mode === 'active-bone' ? 1 : 0,0,0,0]),
    skinWeights: new Float32Array([mode === 'threshold' ? Math.fround(1e-4) : 1,0,0,0,1,0,0,0]) };
  const bones = new Float32Array(32); bones.set(identity()); bones.set(identity(),16); bones[28]=.5;
  const bmi = identity(), world = identity();
  if (mode === 'normal-overflow') world[0]=world[5]=world[10]=Math.fround(1e20);
  const staticPacket = packCharacterGpuSkinStatic(data,{revision:1,boneCapacity:2});
  const frame = packCharacterGpuSkinFrame({revision:1,boneMatrices:bones,bindMatrixInverse:bmi,matrixWorld:world,
    vertexCount:2,boneCount:mode === 'active-bone' ? 1 : 2,vertexCapacity:2,boneCapacity:2,staticPacket});
  const positions = new Float32Array(6), normals = new Float32Array(6);
  skinVertices(data,bones,bmi,world,positions,normals);
  const expected = [];
  for(let i=0;i<2;i++) expected.push(...positions.subarray(i*3,i*3+3),0,...normals.subarray(i*3,i*3+3),0);
  const words = array => Array.from(new Uint32Array(array.buffer,array.byteOffset,array.byteLength/4));
  return { entry_point:'characterSkin',absolute_tolerance:1e-5,relative_tolerance:1e-6,
    cases:[{name:mode,bindings:[Array.from(staticPacket.words),words(frame.boneMatrices),words(frame.params)],expected,dispatch:[2,1,1]}],
    scope:'Tiny independent CPU oracle witnesses only; no real FBX, full pose, reuse, game integration or FPS acceptance.' };
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,out,mode]=process.argv.slice(2);
  if(!root||!out) throw new Error('Usage: character-skinning-fixture.mjs candidateRoot fresh.json [mode]');
  writeFileSync(resolve(out),JSON.stringify(await buildCharacterSkinningFixture(root,mode)),{flag:'wx'});
}
