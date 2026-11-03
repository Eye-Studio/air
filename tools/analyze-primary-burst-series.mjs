import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const requireValue=(condition,message)=>{if(!condition)throw Error(message);};
const number=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
export function analyzePrimaryBurstSeries(reports) {
  requireValue(Array.isArray(reports)&&reports.length===3,'Expected canonical/seed/canonical reports');
  const normalized=[],families=[];
  for(const [i,r] of reports.entries()){
    const s=r?.snapshot,p=r?.primarySelection;
    requireValue(r?.frames===240&&r.primarySelectionStable===true&&r.selectionStable===true,'Incomplete or unstable burst');
    requireValue(Number.isSafeInteger(r.gpuTimingEpoch)&&r.gpuTimingEpoch>0
      &&(!i||r.gpuTimingEpoch>reports[i-1].gpuTimingEpoch),'Timing epoch order');
    requireValue(s?.gpuCapability?.available===true&&s.gpuPassTruncated===false
      &&s.rafCount===240&&s.cpuFrameCount===240&&s.sceneFrameCount===240,'Missing/truncated submitted-frame timing');
    requireValue(s.gpuFrame?.count===120&&number(s.gpuFrame.median)&&s.gpuFrame.median>0&&number(s.gpuFrame.p95),'Whole-frame samples');
    requireValue(p?.resource?.enabled===(i===1)&&p.resource.installing===false&&p.resource.encoding===false
      &&p.cameraMode==='free'&&JSON.stringify(p)===JSON.stringify(r.primarySelectionEnd),'Primary mode/pose');
    const copy=structuredClone(p);delete copy.resource.enabled;normalized.push(JSON.stringify(copy));
    const passes=Object.entries(s.gpuPasses??{});
    requireValue(passes.length>0&&passes.every(([,v])=>v.count===120&&number(v.median)&&number(v.p95)),'Incomplete pass samples');
    requireValue(Object.hasOwn(s.gpuPasses,'planet-mesh-seed')===(i===1),'Seed pass presence');
    families.push(passes.map(([name])=>name).filter(n=>n!=='planet-mesh-seed').sort().join('|'));
    requireValue(JSON.stringify(r.solarSelection)===JSON.stringify(r.solarSelectionEnd),'Solar change');
    if(i)requireValue(JSON.stringify(r.solarSelection)===JSON.stringify(reports[0].solarSelection),'Solar bank mismatch');
  }
  requireValue(new Set(normalized).size===1,'Primary source/pose/size mismatch');
  requireValue(new Set(families).size===1,'Pass-family mismatch (including atmosphere publication)');
  const medians=reports.map(r=>r.snapshot.gpuFrame.median),candidate=medians[1];
  return {scope:'Fixed-pose warm submitted-GPU cost only; not foreground FPS, pixel/root equality or byte-identical workload certification',
    epochs:reports.map(r=>r.gpuTimingEpoch),framesPerSeries:240,retainedSamplesPerSeries:120,wholeGpuMedianMs:medians,
    reductionPercentAgainstControls:[medians[0],medians[2]].map(n=>(1-candidate/n)*100),
    lowerCostThanBothControls:candidate<Math.min(medians[0],medians[2]),passFamily:families[0]};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [a,b,c,out,...extra]=process.argv.slice(2);requireValue(a&&b&&c&&out&&!extra.length,'Expected canonical seed canonical output');
  const reports=await Promise.all([a,b,c].map(async p=>JSON.parse(await readFile(p,'utf8'))));
  const result=analyzePrimaryBurstSeries(reports);await writeFile(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(result));
}
