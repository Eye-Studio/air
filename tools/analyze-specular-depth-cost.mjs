import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export function analyzeSpecularDepthCost(reports,sources,numeric){
  if(reports.length!==3||sources.length!==3)throw Error('Three ordered cost arms required');
  const fields=['hdr','atmosphere','primary','albedo','material','auxiliary','direct','scene'];
  for(const n of numeric){
    if(!n?.pass||n.differences!==0||n.invalid!==0||n.fields?.length!==8||!(n.nonzero>0)
      ||n.width!==788||n.height!==559||n.timingExcluded!==true
      ||JSON.stringify(n.fields.map(f=>f.name))!==JSON.stringify(fields)
      ||n.fields.some(f=>f.differences!==0||f.invalid!==0)
      ||JSON.stringify(n.sources)!==JSON.stringify(sources[0].sources))throw Error('Eight-field exact gate failed');
  }
  if(numeric.length!==2||numeric[0].kind!=='control'||numeric[1].kind!=='candidate')throw Error('Numeric control/candidate required');
  const required=['pro-trace','direct-tiled-light-transport','glass-tiled-light-transport',
    'specular-tiled-light-transport','pro-atmosphere','pro-output'];
  const gpu=reports.map((r,i)=>{
    const s=r.snapshot,c=sources[i],mode=i===1?'candidate':'full',counts=c.sourceFrames;
    if(r.frames!==240||s?.gpuFrame?.count!==120||s.gpuPassTruncated||!s.gpuCapability?.available
      ||s.fgSkipCount||s.backgroundSkipCount||s.uploadBusyCount
      ||required.some(id=>s.gpuPasses?.[id]?.count!==120))throw Error('Incomplete GPU timing arm '+i);
    if(c.mode!==mode||!counts||counts.fallback||counts.comparison
      ||counts[i===1?'candidate':'original']!==240||counts[i===1?'original':'candidate']!==0)
      throw Error('Cost source/mode contamination '+i);
    if(c.width!==788||c.height!==559||!Array.isArray(c.sources)||c.sources.length<2
      ||c.sources.some(x=>!x.unchanged||x.originalSHA256!==x.candidateSHA256)
      ||JSON.stringify(c.sources)!==JSON.stringify(sources[0].sources))throw Error('Source/view drift '+i);
    if(!c.sources.some(x=>x.id==='specularLighting')||!c.sources.some(x=>x.id==='specularSolarLighting'))
      throw Error('Missing affected stages');
    if(![s.gpuFrame.median,s.gpuFrame.p95].every(v=>Number.isFinite(v)&&v>0)
      ||s.gpuFrame.p95<s.gpuFrame.median)throw Error('Invalid timestamps');
    return s.gpuFrame;
  });
  const comparisons=[0,2].map(i=>({control:i,medianChangePercent:(gpu[1].median/gpu[i].median-1)*100,
    p95ChangePercent:(gpu[1].p95/gpu[i].p95-1)*100}));
  return {scope:'Exact dry Specular Z4-to-Z1 dead-work cleanup, not foreground FPS or major Earth performance fix',
    gpu,comparisons,medianRegressionLimitPercent:2,p95RegressionLimitPercent:5,
    accepted:comparisons.every(c=>c.medianChangePercent<=2&&c.p95ChangePercent<=5)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const dir=resolve(process.argv[2]),read=async n=>JSON.parse(await readFile(resolve(dir,n),'utf8'));
  const names=['original-before','candidate','original-after'];
  const result=analyzeSpecularDepthCost(await Promise.all(names.map(n=>read('cost-'+n+'.json'))),
    await Promise.all(names.map(n=>read('cost-'+n+'-source.json'))),
    await Promise.all(['control','candidate'].map(n=>read(n+'-eight-fields.json'))));
  await writeFile(resolve(dir,'cost-analysis.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
}
