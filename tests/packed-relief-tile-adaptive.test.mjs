import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareAdaptivePackedReliefTile} from '../engine/world/packed-relief-tile-adaptive.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
const R=6371000,frame={cameraPosition:[0,0,R+20],bodyCenter:[0,0,0],bodyRadius:R,cameraHeight:20};
function options(bump=false){return {frame,latitude:[-.001,.001],longitude:[-.001,.001],initialSegments:4,
  surface:{referenceOnly:true,runtimeAdmitted:false,samplePosition(p){
    const u=(Math.atan2(p[0],p[2])*180/Math.PI+.001)/.002,v=(.001-Math.asin(p[1]/Math.hypot(...p))*180/Math.PI)/.002;
    const height=100+(bump?Math.exp(-((u-.21)**2+(v-.43)**2)/.003):0);
    return {field:Math.hypot(...p)-R-height};
  }}};}
function closed(tile){
  const edges=new Map(),uv=tile.parameterCoordinates,ids=tile.mesh.indices;
  let area=0;
  const points=new Set();for(let i=0;i<uv.length;i+=2)points.add(uv[i]+':'+uv[i+1]);
  assert.equal(points.size,uv.length/2,'Unique parameter vertices');
  for(let i=0;i<ids.length;i+=3){
    const [a,b,c]=Array.from(ids.subarray(i,i+3)),cross=(uv[b*2]-uv[a*2])*(uv[c*2+1]-uv[a*2+1])-(uv[b*2+1]-uv[a*2+1])*(uv[c*2]-uv[a*2]);
    assert.ok(cross<0,'Consistent nondegenerate parameter winding');area-=cross/2;
  }
  assert.ok(Math.abs(area-1)<1e-12,'Whole parameter tile covered once');
  for(let i=0;i<ids.length;i+=3)for(let k=0;k<3;k++){
    const a=ids[i+k],b=ids[i+(k+1)%3],key=a<b?a+':'+b:b+':'+a;edges.set(key,(edges.get(key)??0)+1);
  }
  for(const [key,count]of edges){
    const [a,b]=key.split(':').map(Number),boundary=[0,1].some(k=>[0,1].some(v=>uv[a*2+k]===v&&uv[b*2+k]===v));
    assert.equal(count,boundary?1:2,'Nonconforming edge '+key);
  }
  for(let i=0;i<tile.mesh.normals.length;i+=3)assert.ok(tile.mesh.normals[i+1]>0,'Outward winding');
}
test('flat tiles stop immediately; local refinement shares every split edge without T junctions',()=>{
  const flat=prepareAdaptivePackedReliefTile(options());assert.equal(flat.status,'sampled-target-met');assert.equal(flat.rounds.length,1);closed(flat.tile);
  const rough=prepareAdaptivePackedReliefTile({...options(true),targetErrorMeters:.01});
  assert.equal(rough.status,'sampled-target-met');assert.ok(rough.rounds.length>1);closed(rough.tile);
  assert.ok(rough.tile.metadata.triangleCount<8192);assert.equal(rough.runtimeAdmitted,false);assert.equal(rough.interiorErrorCertified,false);
  assert.ok(rough.edgeCacheHits>0);assert.equal(rough.totalSampleCalls,rough.tile.metadata.sampleCalls);
});
test('work limits return null tiles and never hide an actual source failure',()=>{
  for(const patch of [{maxSampleCalls:10},{maxTriangles:32,targetErrorMeters:.001},{maxRounds:1,targetErrorMeters:.001}]){
    const r=prepareAdaptivePackedReliefTile({...options(true),...patch});assert.equal(r.status,'budget-exhausted');assert.equal(r.tile,null);
    if(patch.maxSampleCalls)assert.equal(r.totalSampleCalls,10);
  }
  for(const patch of [{initialSegments:3},{maxTriangles:1},{tolerance:.001,targetErrorMeters:.0001}])assert.throws(()=>prepareAdaptivePackedReliefTile({...options(),...patch}));
  const failure=Error('source failure'),o=options();o.surface.samplePosition=()=>{throw failure;};assert.throws(()=>prepareAdaptivePackedReliefTile(o),e=>e===failure);
  const full=prepareAdaptivePackedReliefTile(options()),cap=full.rounds.at(-1).totalSampleCalls+1;
  const held=prepareAdaptivePackedReliefTile({...options(),maxSampleCalls:cap});
  assert.equal(held.rounds.at(-1).badTriangles,0);assert.equal(held.status,'budget-exhausted');
  assert.equal(held.reason,'sample-calls');assert.equal(held.tile,null);assert.equal(held.validation,null);assert.equal(held.totalSampleCalls,cap);
});

test('nonuniform seed owns strict knots and keeps conforming topology and budgets',()=>{
  const knots={u:[0,.1,.5,.9,1],v:[0,.2,.5,.8,1]},original=structuredClone(knots);
  const input=options(true),sample=input.surface.samplePosition;
  input.surface.samplePosition=(...args)=>{knots.u[1]=.3;return sample(...args);};
  const r=prepareAdaptivePackedReliefTile({...input,initialParameters:knots,targetErrorMeters:.01});
  assert.equal(r.status,'sampled-target-met');closed(r.tile);
  assert.equal(r.rounds[0].triangleCount,32);
  assert.equal(r.initialParameterKey,'terrain-seed-v1:'+JSON.stringify([original.u,original.v]));
  assert.ok(r.totalSampleCalls<=250000);assert.ok(r.tile.metadata.triangleCount<=32768);
  for(const u of [[0,.2,.2,.8,1],[0,.2,NaN,.8,1],[0,.2,.8,1],[-1,.2,.5,.8,1]])
    assert.throws(()=>prepareAdaptivePackedReliefTile({...options(),initialParameters:{u,v:original.v}}),/seed knots/);
});

test('bounded diagnostics preserve source work and immutable failure topology',()=>{
  const input={...options(true),maxRounds:1,targetErrorMeters:.001};
  const baseline=prepareAdaptivePackedReliefTile(input);
  const diagnostic=prepareAdaptivePackedReliefTile({...input,diagnosticLimit:2});
  assert.deepEqual(diagnostic.rounds,baseline.rounds);
  assert.equal(diagnostic.totalSampleCalls,baseline.totalSampleCalls);
  assert.equal(diagnostic.status,baseline.status);assert.equal(diagnostic.tile,null);
  assert.equal(diagnostic.unresolved.length,2);
  assert.ok(Object.isFrozen(diagnostic.unresolved[0].positions[0]));
  assert.equal('unresolved' in baseline,false);
  for(const diagnosticLimit of [-1,65,1.5,NaN])
    assert.throws(()=>prepareAdaptivePackedReliefTile({...input,diagnosticLimit}),/Diagnostic limit/);
});
test('real v4 adaptive result retains the declared target and caps',()=>{
  const root=n=>new URL('../docs/evidence/'+n+'/',import.meta.url);
  const e=loadRocketEvidence(root('composed-relief-controls-20261111'),[]),p=loadRocketEvidence(root('atmosphere-query-samples-complete-20261111'),[]);
  const packet=new Float32Array(Uint8Array.from(p.blob(p.archive.cases.attribution.files['probe/global-relief.bin'])).buffer);
  const f=JSON.parse(e.blob(e.archive.cases.composed.files['probe/contexts.json']))[0],d=packet[15];
  const lat=Math.atan2(packet[d+24],packet[d+25])*180/Math.PI,lon=Math.atan2(packet[d+16],packet[d+18])*180/Math.PI;
  const result=prepareAdaptivePackedReliefTile({surface:createPackedReliefSurface(packet),frame:f,latitude:[lat-.005,lat+.005],longitude:[lon-.005,lon+.005]});
  assert.equal(result.targetErrorMeters,.05);assert.ok(result.totalSampleCalls<=250000);
  assert.equal(result.status,'sampled-target-met');
  assert.ok(result.tile.metadata.triangleCount<=32768);assert.equal(result.tile.metadata.interiorSamplesPerAcceptedTriangle,13);
  assert.ok(result.tile.metadata.maxSampledInteriorResidualMeters<=.05);closed(result.tile);
  assert.equal(result.validation.aboveTarget,0);assert.ok(result.validation.maxResidualMeters<=.05);
  assert.equal(result.totalSampleCalls,246359);assert.equal(result.tile.metadata.triangleCount,16974);
  assert.equal(result.runtimeAdmitted,false);
});

test('offset holdout failure cannot publish a tile that passed the refinement stencil',()=>{
  const o=options();o.initialSegments=1;o.targetErrorMeters=.01;
  o.surface.samplePosition=p=>{
    const u=(Math.atan2(p[0],p[2])*180/Math.PI+.001)/.002;
    return {field:Math.hypot(...p)-R-100-Math.sin(4*Math.PI*u)**2*Math.sin(3*Math.PI*u)**2};
  };
  const r=prepareAdaptivePackedReliefTile(o);assert.equal(r.status,'validation-failed');assert.equal(r.reason,'holdout');
  assert.equal(r.tile,null);assert.ok(r.validation.aboveTarget>0);assert.ok(r.validation.maxResidualMeters>.1);
});

test('shared edge-cache values agree with fresh uncached physical probes',()=>{
  const o=options(true),r=prepareAdaptivePackedReliefTile(o),t=r.tile;assert.equal(r.status,'sampled-target-met');
  let maximum=0;
  for(let i=0;i<t.mesh.indices.length;i+=3)for(let k=0;k<3;k++)for(const fraction of [.25,.5,.75]){
    const a=t.mesh.indices[i+k],b=t.mesh.indices[i+(k+1)%3];
    const local=[0,1,2].map(j=>t.mesh.positions[a*3+j]*(1-fraction)+t.mesh.positions[b*3+j]*fraction);
    const p=t.frame.anchor.map((v,j)=>v+t.frame.axes.reduce((sum,axis,n)=>sum+axis[j]*local[n],0));
    maximum=Math.max(maximum,Math.abs(o.surface.samplePosition(p,o.frame).field));
  }
  assert.ok(maximum<=r.trainingTargetErrorMeters+1e-7);
});
