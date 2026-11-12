import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {createPlanetHeightReferenceMotion} from '../engine/world/planet-height-reference-motion.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';
import {boundParentReferenceCoordinateMotion} from '../engine/world/parent-reference-coordinate-motion.mjs';

export function diagnosePlanetReferenceMotion(){
  const source=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const replay=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
  const bytes=source.blob(source.archive.cases.attribution.files['probe/global-relief.bin']);
  const packet=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const model=createPlanetHeightReferenceMotion(packet),field=buildComposedReliefEnvelope(packet);
  const referenceModel=createPlanetHeightReferenceMotion(packet,{referenceParentCoordinates:true});
  const inputs=JSON.parse(replay.blob(replay.archive.cases.classifier.files['probe/inputs.json']));
  const report={rays:inputs.length,bounded:0,unknown:0,components:{},sourceArchive:source.manifest.sha256,
    rayArchive:replay.manifest.sha256,scope:'Retained whole-bracket CPU reference coverage; not current browser FPS or GPU admission'};
  function record(result,target){
    target[result.status]++;
    for(const [name,component]of Object.entries(result.components??{})){
      const counts=target.components[name]??={bounded:0,unknown:0,reasons:{}};
      counts[component.status]++;
      if(component.status==='unknown')counts.reasons[component.reason]=(counts.reasons[component.reason]??0)+1;
      if(component.failedAxes){
        counts.failedAxes??={};
        for(const axis of component.failedAxes)counts.failedAxes[axis]=(counts.failedAxes[axis]??0)+1;
        counts.firstDirectionBounds??=component.directionBounds;
      }
    }
  }
  report.front={rays:0,bounded:0,unknown:0,components:{},referenceParentCoordinates:{bounded:0,unknown:0}};
  report.referenceFront={rays:0,bounded:0,unknown:0,components:{}};
  report.fieldFront={bounded:0,unknown:0,positive:0,negative:0,signCrossing:0,minMargin:null,altitudeFallbacks:{}};
  for(const input of inputs){
    record(model.bound(input),report);
    const classified=classifyEnvelopeRay({t0:input.t0,t1:input.t1,maxQueries:128,
      stopAtFirstUnresolved:true,query:(t0,t1)=>field.querySegment({...input,t0,t1})});
    if(classified.firstUnresolved){
      report.front.rays++;
      report.referenceFront.rays++;
      record(referenceModel.bound({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1}),report.referenceFront);
      const fieldMotion=referenceModel.boundField({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1});
      report.fieldFront[fieldMotion.status]++;
      if(fieldMotion.status==='bounded'){
        report.fieldFront[fieldMotion.derivativeSign===1?'positive':fieldMotion.derivativeSign===-1?'negative':'signCrossing']++;
        if(fieldMotion.derivativeSign!==0)report.fieldFront.minMargin=report.fieldFront.minMargin===null
          ?fieldMotion.absDerivativeLower:Math.min(report.fieldFront.minMargin,fieldMotion.absDerivativeLower);
        if(fieldMotion.derivativeSign===0&&!report.fieldFront.firstSignCrossing){
          const h=fieldMotion.heightMotion;
          report.fieldFront.firstSignCrossing={altitude:fieldMotion.altitudeMotion.altitudeDerivative,
            height:h.referenceHeightSpeed,identity:h.referenceIdentity,
            components:Object.fromEntries(Object.entries(h.components).map(([name,c])=>[name,{
              height:c.referenceHeightSpeed,weight:c.referenceWeight,weightSpeed:c.referenceWeightSpeed,
              mask:c.referenceMask,maskSpeed:c.referenceMaskSpeed}]))};
        }
      }else if(fieldMotion.altitudeMotion?.kind==='fallback'){
        const reason=fieldMotion.altitudeMotion.reason;
        report.fieldFront.altitudeFallbacks[reason]=(report.fieldFront.altitudeFallbacks[reason]??0)+1;
      }
      record(model.bound({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1}),report.front);
      const motion=boundParentReferenceCoordinateMotion({...input,t0:classified.firstUnresolved.t0,
        t1:classified.firstUnresolved.t1,width:packet[2],height:packet[3]});
      report.front.referenceParentCoordinates[motion.referenceCoordinates?.status==='bounded'?'bounded':'unknown']++;
    }
  }
  return report;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  console.log(JSON.stringify(diagnosePlanetReferenceMotion(),null,2));
