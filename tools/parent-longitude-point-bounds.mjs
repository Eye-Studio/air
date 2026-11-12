import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {verifyParentLongitudeScalar} from './parent-longitude-scalar-evidence.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {createPlanetHeightReferenceMotion} from '../engine/world/planet-height-reference-motion.mjs';
import {sub,interval} from '../engine/world/f64-reference-interval.mjs';

/** Retained GPU values, newly evaluated singleton operation-model domains. */
export function diagnoseParentLongitudePointBounds(){
  const upstream=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const e=loadRocketEvidence(new URL('../docs/evidence/parent-longitude-scalar-cas-20261112/',import.meta.url),[
    ['../atmosphere-query-samples-complete-20261111/capture.json.gz','a1f9e06018aaae46fd680b00424cac9ab35e46ea1d11509142bb50a02961f58e']]);
  const read=n=>e.blob(e.archive.cases.scalar.files[n]);
  const verified=verifyParentLongitudeScalar(read,{upstream,selectorSource:readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')});
  const raw=read('probe/field.bin'),packet=new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length));
  const model=buildComposedReliefEnvelope(packet,JSON.parse(read('probe/options.json')));
  const real=createPlanetHeightReferenceMotion(packet,{referenceParentCoordinates:true,referencePointCoordinates:true,
    zeroMaskCameraElision:true,weightedSupportReference:true});
  const contexts=JSON.parse(read('probe/contexts.json')),cases=JSON.parse(read('probe/cases.json')),actual=read('probe/scalar.bin');
  const report={archive:e.manifest.sha256,original:verified,wideUnknownContexts:{},refinedSamples:0,bounded:0,unknown:0,reasons:{},
    sampledReference:{bounded:0,unknown:0,maxDistanceUpperM:0,reasons:{}},
    scope:'Retained sampled GPU values on singleton CPU operation domains; not interval visibility or new GPU execution'};
  for(const c of contexts)if(c.bound.status==='unknown')report.wideUnknownContexts[c.bound.reason]=(report.wideUnknownContexts[c.bound.reason]??0)+1;
  for(const [i,sample]of cases.entries()){
    const context=contexts[sample.context],value=actual.readFloatLE(i*16);
    const reference=real.boundField({...context,t0:sample.t,t1:sample.t});
    if(reference.status==='bounded'&&reference.referenceFieldValue){
      const distance=sub(interval(value,value),reference.referenceFieldValue);
      report.sampledReference.bounded++;
      const upper=Math.max(Math.abs(distance.min),Math.abs(distance.max));
      if(upper>report.sampledReference.maxDistanceUpperM){
        report.sampledReference.maxDistanceUpperM=upper;
        report.sampledReference.worst={case:i,context:sample.context,t:sample.t,value,reference:reference.referenceFieldValue};
      }
    }else{
      report.sampledReference.unknown++;
      const reason=reference.heightMotion?.reason??reference.reason??'Reference field unavailable';
      report.sampledReference.reasons[reason]=(report.sampledReference.reasons[reason]??0)+1;
    }
    if(context.bound.status!=='unknown')continue;
    report.refinedSamples++;
    const b=model.querySegment({...context,t0:sample.t,t1:sample.t});
    if(b.status==='unknown'){
      report.unknown++;report.reasons[b.reason]=(report.reasons[b.reason]??0)+1;
    }else{
      assert.ok(b.field.min<=value&&value<=b.field.max,`Retained singleton sample ${i} outside bound`);
      report.bounded++;
    }
  }
  return report;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  console.log(JSON.stringify(diagnoseParentLongitudePointBounds(),null,2));
