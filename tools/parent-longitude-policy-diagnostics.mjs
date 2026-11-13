import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';
import {canonicalShellInterval} from '../engine/world/canonical-shell-interval.mjs';

/** Front-interval source-operation bounds; no opaque elision or GPU execution. */
export function diagnoseParentLongitudePolicy({tightSmoothstep=false,encloseShell=false,affineVertical=true}={}){
  if(typeof tightSmoothstep!=='boolean')throw TypeError('Tight smoothstep policy must be boolean');
  if(typeof encloseShell!=='boolean')throw TypeError('Shell enclosure policy must be boolean');
  if(typeof affineVertical!=='boolean')throw TypeError('Affine vertical policy must be boolean');
  const source=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const replay=loadRocketEvidence(new URL('../docs/evidence/relief-classifier-20261111/',import.meta.url),[]);
  const bytes=source.blob(source.archive.cases.attribution.files['probe/global-relief.bin']);
  const packet=new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
  const canonical=buildComposedReliefEnvelope(packet);
  const beforeParent=buildComposedReliefEnvelope(packet,{affineVertical,heightPolynomial:true,
    supportCrossings:true,stablePointAngles:true});
  const changed=buildComposedReliefEnvelope(packet,{affineVertical,heightPolynomial:true,
    supportCrossings:true,stablePointAngles:true,finiteParentLongitude:true,tightSmoothstep});
  const inputs=JSON.parse(replay.blob(replay.archive.cases.classifier.files['probe/inputs.json']));
  const report={fronts:0,positive:0,negative:0,zeroIncluded:0,unknown:0,reasons:{},
    wholeRays:{clear:0,blocked:0,unknown:0,sourceClear:0,clippedSourceRays:0,queries:0,maxQueries:0,positiveLeaves:0,verificationQueries:0,reasons:{}},
    beforeParentPolicy:{positive:0,negative:0,zeroIncluded:0,unknown:0},
    fieldPolicy:changed.fieldPolicy,parentLongitudePolicy:changed.parentLongitudePolicy,
    altitudePolicy:changed.altitudePolicy,compositionPolicy:changed.compositionPolicy,pointSupportPolicy:changed.pointSupportPolicy,
    pointAnglePolicy:changed.pointAnglePolicy,sourceArchive:source.manifest.sha256,rayArchive:replay.manifest.sha256,
    ...(tightSmoothstep?{tightSmoothstep:true}:{}),
    ...(encloseShell?{shellEnclosure:{bounded:0,unknown:0,reasons:{}}}:{}),
    scope:'Changed-source full-mixing CPU operation model, no opaque elision; not GPU/FPS acceptance'};
  for(const originalInput of inputs){
    let input=originalInput;
    if(encloseShell&&input.name.startsWith('ray')){
      const shell=canonicalShellInterval({...input,maximumHeight:packet[5],minT:input.requestedMinT,maxT:1e7});
      if(shell.status!=='bounded'||shell.exit.max>1e7){
        report.shellEnclosure.unknown++;const reason=shell.reason??'Shell endpoint exceeds supported domain';
        report.shellEnclosure.reasons[reason]=(report.shellEnclosure.reasons[reason]??0)+1;
        continue;
      }
      report.shellEnclosure.bounded++;
      input={...input,t0:shell.t0,t1:shell.t1};
    }
    report.wholeRays.clippedSourceRays+=Number(input.name.startsWith('ray')&&input.requestedMaxT>input.t1);
    const whole=classifyEnvelopeRay({t0:input.t0,t1:input.t1,maxQueries:128,stopAtFirstUnresolved:true,
      query:(t0,t1)=>changed.querySegment({...input,t0,t1})});
    report.wholeRays[whole.status]++;report.wholeRays.queries+=whole.queries;
    report.wholeRays.maxQueries=Math.max(report.wholeRays.maxQueries,whole.queries);
    assert.equal(whole.coverageComplete,true);
    if(whole.status==='clear'){
      report.wholeRays.sourceClear+=Number(input.name.startsWith('ray'));
      assert.equal(whole.leaves[0].t0,input.t0);assert.equal(whole.leaves.at(-1).t1,input.t1);
      whole.leaves.forEach((leaf,i)=>{
        assert.equal(leaf.kind,'clear');assert.ok(leaf.field.min>0);
        if(i)assert.equal(whole.leaves[i-1].t1,leaf.t0);
        const checked=changed.querySegment({...input,t0:leaf.t0,t1:leaf.t1});
        report.wholeRays.verificationQueries++;
        assert.equal(checked.status,'bounded');assert.deepEqual(checked.field,leaf.field);
        report.wholeRays.positiveLeaves++;
      });
    }else if(whole.firstUnresolved){
      const reason=whole.firstUnresolved.reason??whole.firstUnresolved.kind;
      report.wholeRays.reasons[reason]=(report.wholeRays.reasons[reason]??0)+1;
    }
    const classified=classifyEnvelopeRay({t0:input.t0,t1:input.t1,maxQueries:128,stopAtFirstUnresolved:true,
      query:(t0,t1)=>canonical.querySegment({...input,t0,t1})});
    if(!classified.firstUnresolved)continue;
    report.fronts++;
    const old=beforeParent.querySegment({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1});
    report.beforeParentPolicy[old.status==='unknown'?'unknown':old.field.min>0?'positive':old.field.max<0?'negative':'zeroIncluded']++;
    const r=changed.querySegment({...input,t0:classified.firstUnresolved.t0,t1:classified.firstUnresolved.t1});
    if(r.status==='unknown'){
      report.unknown++;report.reasons[r.reason]=(report.reasons[r.reason]??0)+1;
    }else if(r.field.min>0)report.positive++;
    else if(r.field.max<0)report.negative++;
    else report.zeroIncluded++;
  }
  return report;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  console.log(JSON.stringify(diagnoseParentLongitudePolicy(),null,2));
