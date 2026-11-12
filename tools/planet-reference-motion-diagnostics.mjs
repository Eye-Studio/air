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
  const pointReferenceModel=createPlanetHeightReferenceMotion(packet,{referenceParentCoordinates:true,referencePointCoordinates:true,zeroMaskCameraElision:true,weightedSupportReference:true});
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
  report.refinement={domains:0,uniformSigned:0,mixedSigned:0,unresolved:0,queries:0,terminalSigned:0,terminalUnknown:0,maxDepth:3};
  report.pointReferenceFront={bounded:0,unknown:0,positive:0,negative:0,signCrossing:0};
  report.referenceValueFront={positive:0,negative:0,zeroIncluded:0,unknown:0,oppositeEndpoints:0,endpointQueries:0};
  report.pointRefinement={domains:0,uniformSigned:0,mixedSigned:0,unresolved:0,queries:0,terminalSigned:0,terminalUnknown:0,maxDepth:3};
  report.orderedReference={clear:0,blocked:0,unknown:0,queries:0,completePartitions:0,firstUnresolvedReasons:{},sourceRaysClear:0,maxQueriesPerRay:0};
  function refine(input,owner=referenceModel,target=report.refinement){
    const signs=new Set(),witnesses={};let unresolved=false;
    function visit(t0,t1,depth){
      target.queries++;
      const r=owner.boundField({...input,t0,t1});
      if(r.status==='bounded'&&r.derivativeSign!==0){
        witnesses[r.derivativeSign]??={t0,t1,speed:r.referenceFieldSpeed};
        signs.add(r.derivativeSign);target.terminalSigned++;return;
      }
      const mid=t0+(t1-t0)/2;
      if(depth===target.maxDepth||!(t0<mid&&mid<t1)){
        if(!target.firstTerminalUnknown){
          const actor=r.heightMotion?.components?.actor;
          target.firstTerminalUnknown={t0,t1,parameterWidth:t1-t0,
            fieldSpeed:r.referenceFieldSpeed,actorSpeed:actor?.referenceHeightSpeed,
            x:actor?.coordinateEnvelope?.x,y:actor?.coordinateEnvelope?.y,cells:actor?.cells};
          const pointResult=owner.boundField({...input,t0:mid,t1:mid});
          target.diagnosticEvaluations=(target.diagnosticEvaluations??0)+1;
          target.firstTerminalUnknown.midpoint={status:pointResult.status,
            fieldSpeed:pointResult.referenceFieldSpeed,
            actorSpeed:pointResult.heightMotion?.components?.actor?.referenceHeightSpeed};
        }
        unresolved=true;target.terminalUnknown++;return;
      }
      visit(t0,mid,depth+1);visit(mid,t1,depth+1);
    }
    target.domains++;
    visit(input.t0,input.t1,0);
    if(signs.size===2){
      target.oppositeSignedWitnesses=(target.oppositeSignedWitnesses??0)+1;
      target.firstOppositeWitnesses??=witnesses;
      target.firstOppositeInput??=input;
    }
    target[unresolved?'unresolved':signs.size===1?'uniformSigned':'mixedSigned']++;
  }
  for(const input of inputs){
    record(model.bound(input),report);
    const ordered=classifyEnvelopeRay({t0:input.t0,t1:input.t1,maxQueries:128,stopAtFirstUnresolved:true,
      query:(t0,t1)=>{
        const r=pointReferenceModel.boundField({...input,t0,t1});
        const failed=Object.entries(r.heightMotion?.components??{}).find(([,part])=>part.status!=='bounded');
        return r.status==='bounded'&&r.referenceFieldValue?{status:'bounded',field:r.referenceFieldValue}
          :{status:'unknown',reason:failed?failed[0]+': '+failed[1].reason:r.heightMotion?.reason??r.reason??'Reference field unavailable'};
      }});
    report.orderedReference[ordered.status]++;report.orderedReference.queries+=ordered.queries;
    report.orderedReference.sourceRaysClear+=Number(ordered.status==='clear'&&input.name.startsWith('ray'));
    report.orderedReference.maxQueriesPerRay=Math.max(report.orderedReference.maxQueriesPerRay,ordered.queries);
    report.orderedReference.completePartitions+=Number(ordered.coverageComplete);
    if(ordered.firstUnresolved){
      const reason=ordered.firstUnresolved.reason??ordered.firstUnresolved.kind;
      report.orderedReference.firstUnresolvedReasons[reason]=(report.orderedReference.firstUnresolvedReasons[reason]??0)+1;
      if(ordered.status==='unknown'&&!report.orderedReference.firstUnresolvedDetail){
        const a=ordered.firstUnresolved.t0,b=ordered.firstUnresolved.t1;
        const r=pointReferenceModel.boundField({...input,t0:a,t1:b});
        report.orderedReference.firstUnresolvedDetail={input:{...input,t0:a,t1:b},status:r.status,reason,
          field:r.referenceFieldValue,
          altitude:r.altitudeMotion?.referenceAltitude,height:r.heightMotion?.referenceHeight,
          identity:r.heightMotion?.referenceIdentity,
          components:Object.fromEntries(Object.entries(r.heightMotion?.components??{}).map(([name,c])=>[name,{
            height:c.referenceHeight,weight:c.referenceWeight,mask:c.referenceMask}])),
          points:[a,a+(b-a)/2,b].map(t=>({t,field:pointReferenceModel.boundField({...input,t0:t,t1:t}).referenceFieldValue}))};
        report.orderedReference.unresolvedDiagnosticQueries=4;
      }
    }
    const classified=classifyEnvelopeRay({t0:input.t0,t1:input.t1,maxQueries:128,
      stopAtFirstUnresolved:true,query:(t0,t1)=>field.querySegment({...input,t0,t1})});
    if(classified.firstUnresolved){
      report.front.rays++;
      report.referenceFront.rays++;
      record(referenceModel.bound({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1}),report.referenceFront);
      const fieldMotion=referenceModel.boundField({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1});
      const pointField=pointReferenceModel.boundField({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1});
      report.pointReferenceFront[pointField.status]++;
      const value=pointField.referenceFieldValue;
      if(!value)report.referenceValueFront.unknown++;
      else if(value.min>0)report.referenceValueFront.positive++;
      else if(value.max<0)report.referenceValueFront.negative++;
      else{
        report.referenceValueFront.zeroIncluded++;
        const left=pointReferenceModel.boundField({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t0});
        const right=pointReferenceModel.boundField({...input,t0:classified.firstUnresolved.t1,t1:classified.firstUnresolved.t1});
        report.referenceValueFront.endpointQueries+=2;
        const a=left.referenceFieldValue,b=right.referenceFieldValue;
        if(a&&b&&(a.min>0&&b.max<0||a.max<0&&b.min>0)){
          report.referenceValueFront.oppositeEndpoints++;
          report.referenceValueFront.firstBracket??={input:{...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1},left:a,right:b};
        }
      }
      if(pointField.status==='bounded'&&pointField.derivativeSign===0)
        refine({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1},pointReferenceModel,report.pointRefinement);
      if(pointField.status==='bounded')report.pointReferenceFront[pointField.derivativeSign===1?'positive':pointField.derivativeSign===-1?'negative':'signCrossing']++;
      report.fieldFront[fieldMotion.status]++;
      if(fieldMotion.status==='bounded'){
        if(fieldMotion.derivativeSign===0)refine({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1});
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
