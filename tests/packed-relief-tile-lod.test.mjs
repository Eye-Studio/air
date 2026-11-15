import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePackedReliefTileLOD} from '../engine/world/packed-relief-tile-lod.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {buildPackedReliefTile} from '../engine/world/packed-relief-tile.mjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
const R=6371000,frame={cameraPosition:[0,0,R+20],bodyCenter:[0,0,0],bodyRadius:R,cameraHeight:20};
const options=()=>{const p=new Float32Array(24);p.set([1,1,4,2,100,100,1,100,100]);p.fill(100,16);
  return {surface:createPackedReliefSurface(p),frame,latitude:[-.01,.01],longitude:[-.01,.01]};};
test('flat reference stops at the first sufficient level and preserves uncertified scope',()=>{
  const r=preparePackedReliefTileLOD(options());assert.equal(r.status,'sampled-target-met');assert.equal(r.levels.length,1);
  assert.equal(r.tile.metadata.interiorStencil,'centroid-edges');assert.equal(r.tile.metadata.interiorSampleCount,512);
  assert.equal(r.totalSampleCalls,r.levels[0].sampleCalls);assert.equal(r.runtimeAdmitted,false);assert.equal(r.interiorErrorCertified,false);
});
test('hard sample and segment limits never return a partially qualified tile',()=>{
  const r=preparePackedReliefTileLOD({...options(),maxSampleCalls:10});
  assert.equal(r.status,'budget-exhausted');assert.equal(r.reason,'sample-calls');assert.equal(r.totalSampleCalls,10);assert.equal(r.tile,null);
  const stopped=preparePackedReliefTileLOD({...options(),initialSegments:1,maxSegments:1,targetErrorMeters:.0001});
  assert.equal(stopped.status,'budget-exhausted');assert.equal(stopped.reason,'segments');assert.equal(stopped.tile,null);
});
test('malformed policies and sampler failures are not hidden as ordinary work exhaustion',()=>{
  for(const patch of [{initialSegments:3},{maxSegments:257},{maxSampleCalls:Infinity},{targetErrorMeters:NaN},{initialSegments:16,maxSegments:8}])
    assert.throws(()=>preparePackedReliefTileLOD({...options(),...patch}));
  const failure=Error('source failure'),surface={referenceOnly:true,runtimeAdmitted:false,samplePosition(){throw failure;}};
  assert.throws(()=>preparePackedReliefTileLOD({...options(),surface}),e=>e===failure);
});

test('edge probes detect a narrow profile that centroid-only sampling aliases',()=>{
  const surface={referenceOnly:true,runtimeAdmitted:false,samplePosition(p){
    const u=(Math.atan2(p[0],p[2])*180/Math.PI+.001)/.002;
    return {field:Math.hypot(...p)-R-100-Math.sin(3*Math.PI*u)**2};
  }};
  const o={surface,frame,latitude:[-.001,.001],longitude:[-.001,.001]};
  const centroid=buildPackedReliefTile({...o,latitudeSegments:1,longitudeSegments:1});
  assert.ok(centroid.metadata.maxSampledInteriorResidualMeters<.01);
  const r=preparePackedReliefTileLOD({...o,initialSegments:1,maxSegments:1,targetErrorMeters:.01});
  assert.equal(r.status,'budget-exhausted');assert.ok(r.levels[0].maxResidualMeters>.99);assert.equal(r.tile,null);
});

test('retained real v4 reaches the fixed dyadic cap without pretending the5cm target passed',()=>{
  const root=n=>new URL('../docs/evidence/'+n+'/',import.meta.url);
  const e=loadRocketEvidence(root('composed-relief-controls-20261111'),[]),p=loadRocketEvidence(root('atmosphere-query-samples-complete-20261111'),[]);
  const packet=new Float32Array(Uint8Array.from(p.blob(p.archive.cases.attribution.files['probe/global-relief.bin'])).buffer);
  const frame=JSON.parse(e.blob(e.archive.cases.composed.files['probe/contexts.json']))[0],d=packet[15];
  const lat=Math.atan2(packet[d+24],packet[d+25])*180/Math.PI,lon=Math.atan2(packet[d+16],packet[d+18])*180/Math.PI;
  const r=preparePackedReliefTileLOD({surface:createPackedReliefSurface(packet),frame,latitude:[lat-.005,lat+.005],longitude:[lon-.005,lon+.005]});
  assert.equal(r.status,'budget-exhausted');assert.equal(r.reason,'segments');assert.equal(r.tile,null);
  assert.deepEqual(r.levels.map(x=>x.segments),[8,16,32,64,128]);
  assert.equal(r.totalSampleCalls,219252);assert.ok(r.levels.at(-1).maxResidualMeters>.13);
  assert.ok(r.levels.at(-1).maxResidualMeters<.14);assert.equal(r.interiorErrorCertified,false);
});
