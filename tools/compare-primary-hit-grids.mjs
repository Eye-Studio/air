import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const check=(ok,message)=>{if(!ok)throw Error(message);};
const finite=n=>typeof n==='number'&&Number.isFinite(n);
export function comparePrimaryHitGrids(seed,canonical) {
  check([seed?.width,seed?.height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=32768)
    &&Number.isSafeInteger(seed?.generation)&&seed.generation>=0,'Target shape');
  const a=seed?.view?.primarySeed,b=canonical?.view?.primarySeed;
  check(a?.enabled===true&&a.admitted===true&&typeof a.generation==='string'&&a.revision>0,'Seed was not admitted');
  check(b?.enabled===false&&b.admitted===false&&b.generation===null&&b.revision===0,'Canonical control was not selected');
  for(const key of ['width','height','generation'])check(seed[key]===canonical[key],'Target mismatch: '+key);
  check(seed.view.source===canonical.view.source,'Relief source capability mismatch');
  for(const index of [4,5,6,7,56,57,58,72,73,74,75,76,77,78,79,80,81,82,83,89,107])
    check(finite(seed.view.uniforms[index])&&seed.view.uniforms[index]===canonical.view.uniforms[index],'View/ray mismatch at uniform '+index);
  const x=seed.stats?.bodyDetail?.sampleGrid,y=canonical.stats?.bodyDetail?.sampleGrid;
  check(x&&y&&x.columns===y.columns&&x.rows===y.rows&&Number.isInteger(x.columns)&&Number.isInteger(x.rows)
    &&x.columns>0&&x.columns<=16&&x.rows>0&&x.rows<=16&&x.samples.length===x.columns*x.rows&&y.samples.length===x.samples.length,'Sample grid shape');
  let maximumDistanceDifferenceMeters=0,distanceSum=0,maximumNormalDifference=0,maximumAlbedoDifference=0;
  let invalidSamples=0,flagMismatches=0,comparableHits=0,commonBodyHits=0;let worstPixel=null;
  for(let i=0;i<x.samples.length;i++){
    const p=x.samples[i],q=y.samples[i],column=i%x.columns,row=Math.floor(i/x.columns);
    check(p.x===Math.floor((column+.5)*seed.width/x.columns)&&p.y===Math.floor((row+.5)*seed.height/x.rows)
      &&p.x===q.x&&p.y===q.y,'Sample pixel mismatch');
    if(p.flags!==q.flags)flagMismatches++;
    if(![p.distance,q.distance,p.flags,q.flags].every(finite)
      ||![p.flags,q.flags].every(n=>Number.isInteger(n)&&n>=0&&n<=95&&(n&~95)===0)
      ||![p.normal,q.normal,p.albedo,q.albedo].every(v=>Array.isArray(v)&&v.length===3&&v.every(finite))){invalidSamples++;continue;}
    if(p.distance<0||q.distance<0)continue;
    comparableHits++;if((p.flags&1)&&(q.flags&1))commonBodyHits++;
    const delta=Math.abs(p.distance-q.distance);distanceSum+=delta;
    if(delta>maximumDistanceDifferenceMeters){maximumDistanceDifferenceMeters=delta;worstPixel=[p.x,p.y];}
    maximumNormalDifference=Math.max(maximumNormalDifference,Math.hypot(...p.normal.map((v,j)=>v-q.normal[j])));
    maximumAlbedoDifference=Math.max(maximumAlbedoDifference,...p.albedo.map((v,j)=>Math.abs(v-q.albedo[j])));
  }
  return {scope:'Measured fixed-grid GBuffer comparison only; not all-pixel equality, canonical-field accuracy, ray-error admission, HDR or FPS',
    samples:x.samples.length,comparableHits,commonBodyHits,invalidSamples,flagMismatches,maximumDistanceDifferenceMeters,
    meanDistanceDifferenceMeters:comparableHits?distanceSum/comparableHits:null,maximumNormalDifference,maximumAlbedoDifference,worstPixel,
    unknownPixels:[seed.stats.unknown,canonical.stats.unknown],bodyPixels:[seed.stats.body,canonical.stats.body]};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [seed,canonical,out,...extra]=process.argv.slice(2);check(seed&&canonical&&out&&!extra.length,'Expected seed canonical output');
  const pair=await Promise.all([seed,canonical].map(async p=>JSON.parse(await readFile(p,'utf8'))));
  const result=comparePrimaryHitGrids(...pair);await writeFile(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
}
