import { performance } from 'node:perf_hooks';
import { AnimationMixer } from 'three';
import { loadCharacterSources } from './character-cook.mjs';
import { prepareCharacterModel } from '../engine/character/prepare-model.mjs';
import { prepareBindSkinData, skinVertices } from '../engine/character/skinning.mjs';
import { createCharacterEdgeTopology, getCharacterEdgeTopologySnapshot } from '../engine/character/shadow-edge-topology.mjs';
import { createCharacterEmitterEdgeClassifier } from '../engine/character/line-silhouette-candidates.mjs';

const roots = loadCharacterSources(), root = roots.idle;
const mesh = prepareCharacterModel(root, 1.76);
const skin = prepareBindSkinData(mesh.geometry, mesh.bindMatrix.elements);
const start = performance.now();
const topology = createCharacterEdgeTopology(Float32Array.from(mesh.geometry.attributes.position.array),
  Uint32Array.from(mesh.geometry.index.array));
const topologyMs = performance.now() - start;
const snapshot = getCharacterEdgeTopologySnapshot(topology);
const classifier = createCharacterEmitterEdgeClassifier(topology);
const mixer = new AnimationMixer(root);
const lamps = [
  { name: 'overhead-point-control', a: [0,4,1], b: [0,4,1] },
  { name: 'overhead', a: [-3,4,1], b: [3,4,1] },
  { name: 'near-floor', a: [-3,.2,1], b: [3,.2,1] },
  { name: 'crosses-body', a: [-3,.8,0], b: [3,.8,0] },
];
const rows = [];
for (const [name, fraction] of [['idle',.37], ['running',.2], ['jumping',.4]]) {
  mixer.stopAllAction();
  const clip = roots[name].animations[0];
  mixer.clipAction(clip).reset().play(); mixer.setTime(clip.duration * fraction);
  root.updateMatrixWorld(true); mesh.skeleton.update();
  const positions = new Float32Array(skin.vertexCount * 3);
  skinVertices(skin, mesh.skeleton.boneMatrices, mesh.bindMatrixInverse.elements,
    mesh.matrixWorld.elements, positions, new Float32Array(positions.length));
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<positions.length;i++) { const axis=i%3; lo[axis]=Math.min(lo[axis],positions[i]); hi[axis]=Math.max(hi[axis],positions[i]); }
  const emitterOrigin=[(lo[0]+hi[0])*.5,lo[1],(lo[2]+hi[2])*.5];
  let divergentWelds = 0, maxWeldGapM = 0;
  for (let i=0;i<snapshot.vertexCount;i++) {
    const rep=snapshot.representativeOf[i];
    const gap=Math.hypot(...[0,1,2].map(axis=>positions[i*3+axis]-positions[rep*3+axis]));
    if (gap!==0) { divergentWelds++; maxWeldGapM=Math.max(maxWeldGapM,gap); }
  }
  for (const lamp of lamps) {
    const emitterA=Float32Array.from(lamp.a,(value,i)=>value+emitterOrigin[i]);
    const emitterB=Float32Array.from(lamp.b,(value,i)=>value+emitterOrigin[i]);
    classifier.classify(positions,emitterA,emitterB);
    const times=[]; let result;
    for(let sample=0;sample<5;sample++) {
      const begin=performance.now(); result=classifier.classify(positions,emitterA,emitterB);
      times.push(performance.now()-begin);
    }
    times.sort((a,b)=>a-b);
    rows.push({pose:name,lamp:lamp.name,status:result.status,divergentWelds,maxWeldGapM,
      poseBounds:{lo,hi},emitterA:[...emitterA],emitterB:[...emitterB],
      candidateEdges:result.edgeIds?.length??null,boundaryFaces:result.boundaryFaceIds?.length??null,
      totalEdges:result.edgeCount??snapshot.edges.length/4,rejectedEdges:result.rejectedEdgeCount??null,
      uncertainFaceTests:result.uncertainFaceTests??null,medianCpuMs:times[2],p95CpuMs:times[4]});
  }
}
console.log(JSON.stringify({scope:'CPU candidate producer, not GPU shadows, visibility or gameplay FPS',
  vertexCount:snapshot.vertexCount,triangleCount:snapshot.triangleCount,
  topologyMs,topologyCounts:snapshot.counts,rows},null,2));
