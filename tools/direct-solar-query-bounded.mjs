import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

const [dawn,destination]=process.argv.slice(2);
assert.ok(dawn&&destination,'Expected Dawn module and fresh output directory');
const out=resolve(destination),logs={stdout:[],stderr:[]};
await mkdir(out);
const result=await runOwnedProcess(process.execPath,
  [fileURLToPath(new URL('./direct-shadow-frame-gpu.mjs',import.meta.url)),resolve(dawn),join(out,'probe'),'solar'],
  {deadlineMs:300000,onOutput(stream,data){logs[stream].push(data);}});
for(const [stream,data]of Object.entries(logs))await writeFile(join(out,stream+'.log'),Buffer.concat(data));
await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
