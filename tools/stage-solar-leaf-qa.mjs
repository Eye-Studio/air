import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
const [servedRoot,receiptPath,frozenDist,mode='solar',baseDocument='relief-cohorts-runtime.html',...extra]=process.argv.slice(2);
if(!servedRoot||!receiptPath||!frozenDist||extra.length||!['solar','atmosphere','compare'].includes(mode)
 || !/^[a-zA-Z0-9][a-zA-Z0-9.-]*\.html$/.test(baseDocument))throw Error('Expected served dist, frozen staging receipt, frozen dist, optional solar/atmosphere/compare mode and base HTML filename');
const comparison=mode==='compare',captureTerrain=mode==='atmosphere',prefix=comparison?'sky-body-compare':captureTerrain?'atmosphere-body':'solar-leaf';
const dist=resolve(servedRoot),root=resolve(import.meta.dirname,'..');
const receipt=JSON.parse(await readFile(resolve(receiptPath),'utf8'));
const info=JSON.parse(await readFile(join(resolve(frozenDist),'build-info.json'),'utf8'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
if(info.revision!==receipt.revision||info.dirty!==false)throw Error('Clean cohort provenance required');
const html=await readFile(join(dist,'ground',baseDocument),'utf8');
if(sha(html)!==receipt.htmlSHA256||html.split('<head>').length!==2)throw Error('QA document provenance mismatch');
for(const file of receipt.files)if(sha(await readFile(join(dist,file.name)))!==file.sha256)throw Error('QA bundle hash mismatch');
const result=await build({stdin:{contents:`export {installTransportWorkloadHost} from './tools/candidates/transport-workload-host.mjs';
export {extractSpecularTileRays} from './tools/candidates/transport-workload-binary.mjs';
export {encodeSolarLeafWorkload,summarizeSolarLeafWorkload} from './tools/candidates/solar-leaf-workload.mjs';
export {encodeAtmosphereWorkload} from './tools/candidates/atmosphere-workload.mjs';
${comparison ? "export {applySolarSkyBodyDirectionalGraph} from './tools/candidates/solar-sky-body-directional.mjs';" : ''}`,
 resolveDir:root,sourcefile:'solar-leaf-overlay.mjs'},bundle:true,platform:'browser',format:'esm',write:false,legalComments:'none'});
const bytes=result.outputFiles[0].contents;
if(bytes.length>160*1024)throw Error('Overlay byte budget');
const target=join(dist,'ground');await mkdir(target,{recursive:true});
const moduleName=`${prefix}.${sha(bytes).slice(0,12)}.mjs`;
await writeFile(join(target,moduleName),bytes);
const baseName=`${prefix}-base.${sha(html).slice(0,12)}.html`;
await writeFile(join(target,baseName),html);
const config={revision:info.revision,baseName,baseSHA256:sha(html),moduleName,moduleSHA256:sha(bytes),comparison,
 scope:comparison?'Local explicit Solar comparison, canonical default, unchanged production bundles/layouts. No runtime acceptance from staging.':captureTerrain?'Diagnostic post-Lighting atmosphere body resources including complete terrain storage; not standalone Solar or frame timing.':'Diagnostic post-Lighting scratch copy; production WGSL/bundles unchanged. Not a standalone Solar replay.'};
const safeInfo=JSON.stringify(info).replaceAll('<','\u003c');
const page=`<!doctype html><meta charset="utf-8"><title>${captureTerrain?'Actual atmosphere body inputs':'Actual Solar leaf inputs'}</title>
<body>Loading local input diagnostic...</body><script type="module">
if(!['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw Error('Loopback only');
const api=await import('./${moduleName}');window.EngineSolarLeafQA={...api,buildInfo:${safeInfo}};
const response=await fetch('./${baseName}');if(!response.ok)throw Error('Frozen document unavailable');
const html=await response.text();
const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(html))),v=>v.toString(16).padStart(2,'0')).join('');
if(hash!=='${config.baseSHA256}'||html.split('<head>').length!==2)throw Error('Frozen document hash mismatch');
const inject='<script>(()=>{const a=window.EngineSolarLeafQA;a.installTransportWorkloadHost({window,document,location,buildInfo:a.buildInfo,capturePoint:"after-specularLighting",captureTerrain:${captureTerrain},${comparison ? 'skyDirectionalGraph:(graph)=>a.applySolarSkyBodyDirectionalGraph(graph,window.EngineWgslModuleSelector.functionRange),' : ''}encodeTransportWorkload:a.${captureTerrain?'encodeAtmosphereWorkload':'encodeSolarLeafWorkload'},extractSpecularTileRays:a.extractSpecularTileRays,summarizeWorkload:a.summarizeSolarLeafWorkload});})();<'+ '/script>';
document.open();document.write(html.replace('<head>','<head>'+inject));document.close();
</script>`;
await writeFile(join(target,`${prefix}-runtime.html`),page);
await writeFile(join(target,`${prefix}-stage.json`),JSON.stringify(config,null,2));
console.log(JSON.stringify(config));
