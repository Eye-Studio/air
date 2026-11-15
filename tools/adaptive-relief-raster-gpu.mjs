import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {run} from './geographic-raster-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

const [dawn,destination,child,depthMode='interpolated',ownerMode='paired']=process.argv.slice(2);
assert.ok(dawn&&destination);
if(child==='child'){
  const report=await run([resolve(dawn),resolve(destination),'ray-aligned',ownerMode,'adaptive',depthMode]);
  console.log(JSON.stringify(report));if(!report.accepted)process.exitCode=1;
}else{
  const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child',depthMode,ownerMode],
    {deadlineMs:90000,onOutput:(name,data)=>logs[name].push(data)});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
  console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
