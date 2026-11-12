import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {verifyRadialGpuBounds} from './radial-gpu-bounds-evidence.mjs';
import {boundRadialAltitudeReferenceError} from '../engine/world/radial-altitude-reference-error.mjs';
import {boundPackedLodAltitudeMotion} from '../engine/terrain/lod-packed-altitude-motion.mjs';
import {boundHistoricalPackedMotion} from '../tests/helpers/lod-f32-reference-history.mjs';

function reference(c,t){
  const radial=c.cameraPosition.map((x,i)=>x-c.bodyCenter[i]),length=Math.hypot(...radial),up=radial.map(x=>x/length);
  const d=c.origin.map((x,i)=>x+c.direction[i]*t-c.cameraPosition[i]);
  const vertical=d.reduce((s,x,i)=>s+x*up[i],0),h=c.cameraHeight+vertical;
  const tangent=d.map((x,i)=>x-up[i]*vertical),tt=tangent.reduce((s,x)=>s+x*x,0),r=c.bodyRadius;
  return (h*(2*r+h)+tt)/(Math.sqrt((r+h)*(r+h)+tt)+r);
}

/** Offline reuse of already authenticated scalar GPU records. Never dispatches. */
export function checkRetainedRadialReferenceError(){
  const e=loadRocketEvidence(new URL('../docs/evidence/radial-gpu-bounds-20261112/',import.meta.url),[]);
  const h=loadRocketEvidence(new URL('../docs/evidence/radial-altitude-20261111/',import.meta.url),[]);
  const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const read=n=>e.blob(e.archive.cases.radial.files[n]),old=n=>h.blob(h.archive.cases.altitude.files['probe/'+n]);
  const options={originalContexts:old('contexts.json'),historicalActual:old('actual.bin'),
    cohorts:Object.fromEntries(['real','toy','invalid'].map(n=>[n,old('uniforms-'+n+'.bin')])),
    canonicalSource:p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString(),
    selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')};
  verifyRadialGpuBounds(read,options);
  const contexts=JSON.parse(read('probe/contexts.json')),actual=read('probe/actual.bin');
  let bounded=0,unknown=0,samples=0,maxObservedErrorM=0,maxBoundM=0,zeroReserveFailures=0;
  const motionCoverage={bounded:0,fallbacks:{}};
  const historicalMotionCoverage={bounded:0,fallbacks:{}};
  const motionDelta={newlyBounded:0,lost:0};
  contexts.forEach((c,i)=>{
    const model=boundRadialAltitudeReferenceError(c);
    const motion=boundPackedLodAltitudeMotion(c);
    const historical=boundHistoricalPackedMotion(c);
    if(historical.kind==='fallback')historicalMotionCoverage.fallbacks[historical.reason]=(historicalMotionCoverage.fallbacks[historical.reason]??0)+1;
    else historicalMotionCoverage.bounded++;
    if(motion.kind!=='fallback'&&historical.kind==='fallback')motionDelta.newlyBounded++;
    if(motion.kind==='fallback'&&historical.kind!=='fallback')motionDelta.lost++;
    if(motion.kind==='fallback')motionCoverage.fallbacks[motion.reason]=(motionCoverage.fallbacks[motion.reason]??0)+1;
    else{
      motionCoverage.bounded++;
      assert.equal(model.status,'bounded');
      assert.equal(motion.referenceValueErrorUpperM,model.errorUpperM);
      assert.equal(motion.runtimeAdmitted,false);
      assert.equal(motion.gpuCertified,false);
    }
    if(model.status!=='bounded'){unknown++;return;}
    bounded++;maxBoundM=Math.max(maxBoundM,model.errorUpperM);
    for(let k=0;k<5;k++){
      const value=actual.readFloatLE(i*96+16+k*16),t=actual.readFloatLE(i*96+20+k*16);
      const ref=reference(c,t),difference=Math.abs(value-ref);
      const hostReserve=128*Number.EPSILON*(1+c.bodyRadius+Math.abs(c.cameraHeight)+t+
        [...c.origin,...c.cameraPosition,...c.bodyCenter].reduce((s,x)=>s+Math.abs(x),0));
      assert.ok(Number.isFinite(value)&&Number.isFinite(ref)&&Number.isFinite(hostReserve));
      assert.ok(difference<=model.errorUpperM+hostReserve,`Reference error ${i}/${k}`);
      if(difference>hostReserve)zeroReserveFailures++;
      maxObservedErrorM=Math.max(maxObservedErrorM,difference);samples++;
    }
  });
  assert.equal(bounded,2461);
  assert.equal(unknown,1);
  assert.equal(samples,12305);
  assert.deepEqual(historicalMotionCoverage,{bounded:1818,fallbacks:{'reference-sign-crossing':643,'unsupported-rounded-altitude':1}});
  assert.deepEqual(motionCoverage,{bounded:1900,fallbacks:{'reference-sign-crossing':561,'unsupported-rounded-altitude':1}});
  assert.deepEqual(motionDelta,{newlyBounded:82,lost:0});
  assert.ok(zeroReserveFailures>0);
  return {bounded,unknown,samples,maxObservedErrorM,maxBoundM,zeroReserveFailures,motionCoverage,historicalMotionCoverage,motionDelta,
    sourceArchive:e.manifest.sha256,
    scope:'Offline comparison of retained sampled GPU scalars to new CPU model; not new GPU execution, continuous proof, root/normal/FPS or runtime admission'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  console.log(JSON.stringify(checkRetainedRadialReferenceError(),null,2));
