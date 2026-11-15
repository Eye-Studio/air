import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

const [dawn,destination]=process.argv.slice(2);assert.ok(dawn&&destination);
const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
const driver=fileURLToPath(new URL('./static-mesh-query-gpu.mjs',import.meta.url));
const owner=await runOwnedProcess(process.execPath,[driver,resolve(dawn),join(out,'probe'),'adaptive','ray-aligned'],
  {deadlineMs:90000,onOutput:(name,data)=>logs[name].push(data)});
for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));
if(!owner.passed)process.exitCode=1;
