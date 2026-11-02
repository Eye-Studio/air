import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const modes=['full','candidate','full'];
const passes=['pro-trace','direct-tiled-light-transport','glass-tiled-light-transport',
  'specular-tiled-light-transport','pro-atmosphere','pro-output'];
export function analyzeScreenReflectionCost(runs){
  if(!Array.isArray(runs)||runs.length!==3)throw Error('Three ordered original/candidate/original captures required');
  let identity=null,dimensions=null;const metrics=[];
  for(let i=0;i<3;i++){
    const {report,status}=runs[i],s=report?.snapshot,source=status?.source,c=source?.sourceFrames;
    if(report?.frames!==240||s?.gpuCapability?.available!==true||s.gpuPassTruncated!==false
      ||source?.mode!==modes[i]||status.diagnosticFrames!==0||source.disabled
      ||!c||c.fallback!==0||c.comparison!==0||c[modes[i]==='full'?'original':'candidate']<240
      ||c[modes[i]==='full'?'candidate':'original']!==0)throw Error('Incomplete or instrumented source/frame capture');
    if(['fgSkipCount','throttledCount','backgroundSkipCount','uploadBusyCount'].some(k=>s[k]!==0))
      throw Error('Skipped/throttled frames');
    if(source.plan?.join('|')!=='trace|direct|glass|specular|atmosphere|output')throw Error('Different render workload');
    for(const m of [s.gpuFrame,...passes.map(p=>s.gpuPasses?.[p])])
      if(m?.count!==120||!Number.isFinite(m.median)||!Number.isFinite(m.p95)||m.median<0||m.p95<m.median)
        throw Error('Missing or invalid GPU timestamps');
    if(s.gpuFrame.median<=0)throw Error('Zero GPU time');
    const ids=source.sources;if(!Array.isArray(ids)||!ids.length)throw Error('Source identities missing');
    if(ids.some(r=>!/^[a-f0-9]{64}$/.test(r.originalSHA256)||!/^[a-f0-9]{64}$/.test(r.candidateSHA256)))
      throw Error('Invalid source identity');
    const changed=ids.filter(r=>r.originalSHA256!==r.candidateSHA256);
    if(changed.length!==1||changed[0].id!=='specularExpand')throw Error('Only one Expand replacement permitted');
    const current=JSON.stringify(ids),size=JSON.stringify([source.width,source.height]);
    if(!Number.isSafeInteger(source.width)||!Number.isSafeInteger(source.height)||source.width<=0||source.height<=0)
      throw Error('Invalid view dimensions');
    if(i&&(current!==identity||size!==dimensions))throw Error('Source bank or resolution changed between runs');
    identity=current;dimensions=size;metrics.push(s.gpuFrame);
  }
  const candidate=metrics[1],controls=[metrics[0],metrics[2]];
  const gains=controls.map(c=>100*(c.median-candidate.median)/c.median);
  const tails=controls.map(c=>100*(candidate.p95-c.p95)/c.p95);
  return {accepted:gains.every(g=>g>=5)&&tails.every(t=>t<=5),medianMs:metrics.map(m=>m.median),
    p95Ms:metrics.map(m=>m.p95),medianGainPercent:gains,p95RegressionPercent:tails,
    gates:{minimumMedianGainPercent:5,maximumP95RegressionPercent:5},
    scope:'240 bounded submitted frames / latest120 GPU timestamp samples per run; not foreground FPS'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const folder=resolve(process.argv[2]||'docs/evidence/screen-reflection-scene-2026-11-02');
  const runs=[];
  for(const mode of ['original-before','candidate','original-after']){
    const report=JSON.parse(await readFile(resolve(folder,'cost-'+mode+'.json'),'utf8'));
    const status=JSON.parse(await readFile(resolve(folder,'cost-'+mode+'-source.json'),'utf8'));runs.push({report,status});
  }
  console.log(JSON.stringify(analyzeScreenReflectionCost(runs),null,2));
}
