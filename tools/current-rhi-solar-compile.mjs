// Exact current RHI source, independent of historical capture-variant host.
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,isAbsolute} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {compileStage,dawnCreateOptions} from './dawn-capture-compile.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function parseCurrentSolarArgs(args){
  if(args.length!==2||!args.every(isAbsolute)) throw Error('Absolute Dawn index.js and fresh output directory required');
  return {modulePath:args[0],output:args[1]};
}

async function child(modulePath){
  if(!isAbsolute(modulePath))throw Error('Absolute Dawn module required');
  const {buildCurrentSolarCompileStage}=await import('./current-solar-compile-stage.mjs');
  const {stage,...provenance}=await buildCurrentSolarCompileStage();
  console.error(JSON.stringify({event:'provenance',...provenance,
    modulePath,moduleSHA256:sha(await readFile(modulePath)),
    dumpShaders:true,compileOnly:true,gpuDispatch:false}));
  const api=await import(pathToFileURL(modulePath).href);
  Object.assign(globalThis,api.globals);
  const gpu=api.create(dawnCreateOptions('d3d12',true));
  const result=await withDawnRuntime(gpu,()=>compileStage(gpu,stage));
  console.error(JSON.stringify({event:'result',...result}));
  if(!result.ok)process.exitCode=1;
}

export async function runCurrentSolarCompile(args){
  const {modulePath,output}=parseCurrentSolarArgs(args);
  await mkdir(output);
  const logs={stdout:[],stderr:[]},sizes={stdout:0,stderr:0};
  const cap=16*1024*1024;
  let truncated=false;
  const result=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),'--child',modulePath],{
    deadlineMs:120000,onOutput:(stream,data)=>{
      const remaining=cap-sizes[stream];
      if(data.length>remaining)truncated=true;
      if(remaining>0){const kept=data.subarray(0,remaining);logs[stream].push(kept);sizes[stream]+=kept.length;}
    },
  });
  for(const stream of ['stdout','stderr'])await writeFile(resolve(output,stream+'.log'),Buffer.concat(logs[stream]),{flag:'wx'});
  const receipt={...result,truncated,passed:result.passed&&!truncated,
    compileOnly:true,gpuDispatch:false,deadlineMs:120000,
    limitation:'Deadline/log bounds only; no OS memory quota or cache-hit/cold-start control.'};
  await writeFile(resolve(output,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
  return receipt;
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const args=process.argv.slice(2);
  (args[0]==='--child'&&args.length===2?child(args[1]):runCurrentSolarCompile(args))
    .then(result=>{if(result){console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;}})
    .catch(error=>{console.error(error);process.exitCode=1;});
}
