import test from 'node:test';
import assert from 'node:assert/strict';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {buildPackedReliefTile} from '../engine/world/packed-relief-tile.mjs';
import {createRebasedStaticMeshQuery} from '../engine/render/rebased-static-mesh-query.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
const R=6371000;
const frame={cameraPosition:[0,0,R+20],bodyCenter:[0,0,0],bodyRadius:R,cameraHeight:20};
const flat=()=>{const p=new Float32Array(24);p.set([1,1,4,2,100,100,1,100,100]);p.fill(100,16);return createPackedReliefSurface(p);};
const options=()=>({surface:flat(),frame,latitude:[-.01,.01],longitude:[-.01,.01],latitudeSegments:4,longitudeSegments:4});
test('prepared vertices solve the composed reference and feed the shared rebased mesh/BVH adapter',()=>{
  const o=options(),tile=buildPackedReliefTile(o),{anchor,axes}=tile.frame;
  assert.equal(tile.metadata.vertexCount,25);assert.equal(tile.metadata.triangleCount,32);
  assert.ok(tile.metadata.maxVertexFieldResidualMeters<1e-4);
  for(let i=0;i<25;i++){
    const p=[0,1,2].map(k=>anchor[k]+axes.reduce((sum,axis,j)=>sum+axis[k]*tile.mesh.positions[i*3+j],0));
    assert.ok(Math.abs(o.surface.samplePosition(p,frame).field)<1e-4);
    assert.ok(Math.abs(Math.hypot(...tile.mesh.normals.subarray(i*3,i*3+3))-1)<1e-6);
  }
  const prepared=createRebasedStaticMeshQuery({meshes:[{...tile.mesh,materialIndex:0}],anchor,axes,queryOrigin:anchor});
  assert.equal(prepared.packet.triCount,32);assert.ok(prepared.maxObservedComponentRoundingMeters<.001);
  assert.equal(tile.metadata.runtimeAdmitted,false);assert.equal(tile.metadata.interiorErrorCertified,false);
  assert.equal(tile.metadata.interiorSampleCount,32);assert.ok(tile.metadata.maxSampledInteriorResidualMeters>0);
});

test('real v4 tile reports interior approximation loss instead of treating accurate vertices as an error bound',()=>{
  const root=n=>new URL('../docs/evidence/'+n+'/',import.meta.url);
  const e=loadRocketEvidence(root('composed-relief-controls-20261111'),[]),p=loadRocketEvidence(root('atmosphere-query-samples-complete-20261111'),[]);
  const packet=new Float32Array(Uint8Array.from(p.blob(p.archive.cases.attribution.files['probe/global-relief.bin'])).buffer);
  const frame=JSON.parse(e.blob(e.archive.cases.composed.files['probe/contexts.json']))[0],d=packet[15];
  const lat=Math.atan2(packet[d+24],packet[d+25])*180/Math.PI,lon=Math.atan2(packet[d+16],packet[d+18])*180/Math.PI;
  const tile=buildPackedReliefTile({surface:createPackedReliefSurface(packet),frame,
    latitude:[lat-.005,lat+.005],longitude:[lon-.005,lon+.005]});
  assert.equal(tile.metadata.vertexCount,289);assert.equal(tile.metadata.triangleCount,512);
  assert.ok(tile.metadata.maxVertexFieldResidualMeters<1e-4);
  assert.ok(tile.metadata.maxSampledInteriorResidualMeters>.62&&tile.metadata.maxSampledInteriorResidualMeters<.64);
  assert.ok(tile.metadata.rmsSampledInteriorResidualMeters>.12&&tile.metadata.rmsSampledInteriorResidualMeters<.13);
  assert.equal(tile.metadata.interiorErrorCertified,false);assert.equal(tile.metadata.runtimeAdmitted,false);
});
test('frame and geographic inputs are snapshotted before sampling callbacks can mutate the caller',()=>{
  const o=options(),f={...frame,cameraPosition:frame.cameraPosition.slice(),bodyCenter:frame.bodyCenter.slice()};
  const original=o.surface;let first=true;
  o.frame=f;o.surface={referenceOnly:true,runtimeAdmitted:false,samplePosition(p,c){
    if(first){first=false;f.cameraPosition.fill(NaN);o.latitude.fill(NaN);}return original.samplePosition(p,c);
  }};
  const tile=buildPackedReliefTile(o);assert.deepEqual(tile.metadata.latitude,[-.01,.01]);assert.ok(tile.mesh.positions.every(Number.isFinite));
});
test('nonconvergence, invalid regions and excessive work never publish partial geometry',()=>{
  for(const patch of [{latitude:[85,86]},{longitude:[170,-170]},{longitudeSegments:257},{maxIterations:0},{tolerance:.1},{maxLocalMeters:1}])
    assert.throws(()=>buildPackedReliefTile({...options(),...patch}));
  assert.throws(()=>buildPackedReliefTile({...options(),maxIterations:1}),/converge/);
  const surface={referenceOnly:true,runtimeAdmitted:false,samplePosition:()=>({field:NaN})};
  assert.throws(()=>buildPackedReliefTile({...options(),surface}),/Nonfinite/);
});

test('sampler callbacks cannot mutate the owned frame used for vertex convergence',()=>{
  for(const mutate of [c=>{c.cameraHeight+=10;},c=>{c.cameraPosition[0]+=10;},c=>{c.bodyCenter[0]+=10;}]){
    const o=options(),original=o.surface;
    o.surface={referenceOnly:true,runtimeAdmitted:false,samplePosition(p,c){mutate(c);return original.samplePosition(p,c);}};
    assert.throws(()=>buildPackedReliefTile(o),TypeError);
  }
});
