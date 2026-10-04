import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {decodeGlassOpticalSnapshot} from '../engine/water/optical-snapshot.mjs';
import {stageFloorBoundarySamples} from '../engine/water/floor-boundary-samples.mjs';

const [path,spacingText,mode]=process.argv.slice(2),spacing=Number(spacingText);
if(!path||!spacingText||!Number.isFinite(spacing)||spacing<=0||process.argv.length>5
  ||(mode!==undefined&&mode!=='--csr'))
  throw Error('measure-floor-boundary.mjs <optical-snapshot.bin> <spacing-m> [--csr]');
const bytes=new Uint8Array(readFileSync(path));
const {header,buffers}=decodeGlassOpticalSnapshot(bytes);
const cap=new DataView(buffers.components.buffer,buffers.components.byteOffset,buffers.components.byteLength);
const count=cap.getUint32(4,true),floorY=cap.getFloat32(16,true);
if(cap.getUint32(0,true)!==2||count>512||cap.getUint32(12,true)!==0)
  throw Error('expected bounded full cap packet v2');
// Component-cap construction preserves every admitted raw particle xyz, even
// nonisolated records with radius0. This is geometry evidence, NOT restart state.
const positions=new Float32Array(count*4);
for(let i=0;i<count;i++)for(let k=0;k<3;k++)positions[i*4+k]=cap.getFloat32((i+2)*16+k*4,true);
// Explicit diagnostic ceilings; never changes the runtime/default sampler budget.
const options={spacing,floorY,maxSamples:65536,maxVisits:10000000};
const start=performance.now(),boundary=stageFloorBoundarySamples(positions,options);
const samplerWallMs=performance.now()-start;
let activeSolidCount=0;
for(let b=0;b<boundary.count;b++){
  const p=boundary.positions;
  for(let f=0;f<count;f++){
    if(Math.hypot(p[b*4]-positions[f*4],p[b*4+1]-positions[f*4+1],p[b*4+2]-positions[f*4+2])<boundary.support){activeSolidCount++;break;}
  }
}
const rounding=(points)=>{
  let maxAbsoluteErrorM=0;
  for(let i=0;i<points.length;i++)if(i%4!==3)
    maxAbsoluteErrorM=Math.max(maxAbsoluteErrorM,Math.abs(Math.fround(points[i])-points[i]));
  return maxAbsoluteErrorM;
};
const shifted=Float64Array.from(positions,(v,i)=>i%4===0?v+4000:v);
const shiftedBoundary=stageFloorBoundarySamples(shifted,{...options,anchorXZ:[4000,0]});
const sameIndices=boundary.index.length===shiftedBoundary.index.length
  &&boundary.index.every((v,i)=>v===shiftedBoundary.index[i]);
let csr;
if(mode==='--csr'){
  const {buildBoundaryEnergyNeighborhood:build}=await import('../engine/water/boundary-energy-neighborhood.mjs');
  const {boundaryEnergyCsrReference:evaluate}=await import('../tests/boundary-energy-csr-reference.mjs');
  const start=performance.now(),graph=build(positions,boundary.positions,{support:boundary.support});
  const graphWallMs=performance.now()-start,n=graph.countF+graph.countB;
  let maxDegree=0;
  for(let i=0;i<n;i++)maxDegree=Math.max(maxDegree,graph.offsets[i+1]-graph.offsets[i]);
  const sampledRows=[];
  for(let sample=0;sample<24;sample++){
    const i=sample<8?sample:((sample*7919)%n),expected=[];
    for(let j=0;j<n;j++)if(Math.hypot(graph.positions[i*4]-graph.positions[j*4],
      graph.positions[i*4+1]-graph.positions[j*4+1],graph.positions[i*4+2]-graph.positions[j*4+2])<=graph.support)expected.push(j);
    const actual=graph.neighbors.subarray(graph.offsets[i],graph.offsets[i+1]);
    if(actual.length!==expected.length||!actual.every((v,k)=>v===expected[k]))throw Error('real snapshot CSR row mismatch '+i);
    sampledRows.push({id:i,degree:actual.length});
  }
  // Numerical diagnostic coefficients, not calibrated glass/floor wetting data.
  const physical={spacing:boundary.spacing,epsilon:.05,gammaFV:.0728,gammaFB:.031,gammaBV:.092,gammaBF:.047};
  const forceStart=performance.now(),result=evaluate(graph,physical);
  const forceWallMs=performance.now()-forceStart;
  const dry=build(new Float64Array(),boundary.positions,{support:boundary.support});
  const dryResult=evaluate(dry,physical);
  csr={neighborhoodHash:createHash('sha256').update(readFileSync(new URL('../engine/water/boundary-energy-neighborhood.mjs',import.meta.url))).digest('hex'),
    referenceHash:createHash('sha256').update(readFileSync(new URL('../tests/boundary-energy-csr-reference.mjs',import.meta.url))).digest('hex'),
    count:n,edges:graph.neighbors.length,maxDegree,candidateVisits:graph.visited,graphWallMs,forceWallMs,
    physical,energyJ:result.energy,dryBoundaryEnergyJ:dryResult.energy,excessEnergyJ:result.energy-dryResult.energy,
    reactionFluidN:result.reactionF,reactionBoundaryN:result.reactionB,netForceN:result.netForce,torqueNm:result.torque,
    sampledRows,scope:'Full CPU CSR and frozen finite-patch energy/central pair forces; 24 brute rows, not all-pairs completeness or runtime/GPU acceptance'};
}
console.log(JSON.stringify({snapshotHash:createHash('sha256').update(bytes).digest('hex'),frame:header.frame,
  samplerHash:createHash('sha256').update(readFileSync(new URL('../engine/water/floor-boundary-samples.mjs',import.meta.url))).digest('hex'),
  fluidCount:count,floorY,spacing:boundary.spacing,support:boundary.support,solidCount:boundary.count,
  activeSolidCount,combinedCount:count+boundary.count,allPairs512Supported:count+boundary.count<=512,
  candidateVisits:boundary.visited,samplerWallMs,volumePerSolidM3:boundary.volume,
  localF32MaxErrorM:rounding(boundary.positions),shift4000F32MaxErrorM:rounding(shiftedBoundary.positions),
  translatedLatticeIndicesIdentical:sameIndices,
  csr,
  scope:'Captured render-packet geometry and finite floor stencil; NOT solver restart, forces, GPU, puddle or gameplay FPS'},null,2));
