import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {run} from './geographic-raster-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

const [dawn,destination,mode]=process.argv.slice(2);
assert.ok(dawn&&destination,'Dawn entry and new output directory required');
if(mode==='child'){
  const report=await run([resolve(dawn),resolve(destination),'ray-aligned','paired','conforming','ray-plane']);
  console.log(JSON.stringify(report));if(!report.accepted)process.exitCode=1;
}else{
  assert.equal(mode,undefined,'Only the bounded parent or its owned child is supported');
  const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,
    [fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput:(name,data)=>logs[name].push(data)});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
  console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
