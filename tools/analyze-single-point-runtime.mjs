import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import jpeg from 'jpeg-js';
const root=resolve(import.meta.dirname,'..'),dir=join(root,'docs/evidence/planet-regression-isolation-2026-10-30');
const modes=['single1','full','single2'];
const load=(mode,suffix)=>readFileSync(join(dir,`single-point-runtime-fixed-${mode}${suffix}`));
const reports=modes.map(m=>JSON.parse(load(m,'-report.json')));
const states=modes.map(m=>JSON.parse(load(m,'-state.json')));
const images=modes.map(m=>jpeg.decode(load(m,'.jpg'),{useTArray:true}));
for(let i=0;i<modes.length;i++){
 const r=reports[i],s=r.snapshot,h=states[i].host,expected=i===1?'full':'single-point-v3';
 if(r.frames!==240||s.gpuFrame.count!==120||!Number.isFinite(s.gpuFrame.median)||s.gpuPassTruncated
  ||s.fgSkipCount||s.throttledCount||s.backgroundSkipCount||s.uploadBusyCount||!s.gpuCapability?.available)throw Error('Incomplete GPU samples');
 if(states[i].sourceRevision!=='f869cbbad37244847e1adba049afa1010bbe2c6e'||h.current?.current!==expected
  ||h.errors.length||h.reflections?.base!=='ready'||!h.reflections.atmosphereReady||h.generatedFrames)throw Error('Source/state mismatch');
 if(!Array.isArray(states[i].logs)||states[i].logs.some(row=>row.level==='error'))throw Error('Captured console error');
 for(const id of ['pro-trace','direct-tiled-light-transport','glass-tiled-light-transport','pro-atmosphere',
  'specular-stage-specularExpand','specular-stage-specularSolarLighting'])if(s.gpuPasses[id]?.count!==120)throw Error('Incomplete pass '+id);
 if(images[i].width!==1577||images[i].height!==1119)throw Error('Unmatched presentation dimensions');
}
const roi={x:0,y:310,width:847,height:777};
function diff(a,b){let max=0,sum=0,nonzero=0,count=0;
 for(let y=roi.y;y<roi.y+roi.height;y++)for(let x=roi.x;x<roi.x+roi.width;x++)for(let c=0;c<3;c++){
  const n=(y*a.width+x)*4+c,d=Math.abs(a.data[n]-b.data[n]);max=Math.max(max,d);sum+=d;nonzero+=Number(d!==0);count++;
 }return {max,mean:sum/count,nonzero,components:count};
}
const clocks=modes.map(mode=>{
 const rows=load(mode,'-clocks.csv').toString('utf8').trim().split(/\r?\n/).map(l=>l.split(',').map(s=>s.trim()));
 if(rows.length!==30||rows.some(r=>r.length!==6))throw Error('Incomplete clock observations');
 return {mode,samples:rows.length,pstates:[...new Set(rows.map(r=>r[1]))],graphicsMHz:[...new Set(rows.map(r=>r[2]))],memoryMHz:[...new Set(rows.map(r=>r[3]))]};
});
const values=reports.map(r=>r.snapshot.gpuFrame.median);
const result={scope:'Matched fixed f869 whole-encoder GPU cost, NOT foreground game FPS or paired cold compilation',modes,
 gpuMedianMs:values,gpuP95Ms:reports.map(r=>r.snapshot.gpuFrame.p95),
 reductionPercent:[(1-values[0]/values[1])*100,(1-values[2]/values[1])*100],
 expandMs:reports.map(r=>r.snapshot.gpuPasses['specular-stage-specularExpand'].median),
 solarMs:reports.map(r=>r.snapshot.gpuPasses['specular-stage-specularSolarLighting'].median),
 roi,fullVsSingle1:diff(images[0],images[1]),single2VsSingle1:diff(images[0],images[2]),clocks,
 limits:'Display JPEG only, not lossless HDR. Fixed scene and unlocked clocks sampled separately. Ordinary movement, stereo, native, public remain separate.'};
writeFileSync(join(dir,'single-point-runtime-fixed-analysis.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
