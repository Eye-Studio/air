import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
const [dawn,destination,mode]=process.argv.slice(2),out=resolve(destination),logs={stdout:[],stderr:[]};
await mkdir(out);
const result=await runOwnedProcess(process.execPath,[fileURLToPath(new URL('./stellar-sky-gpu.mjs',import.meta.url)),resolve(dawn),join(out,'probe'),...(mode?[mode]:[])],
  {deadlineMs:180000,onOutput(stream,data){logs[stream].push(data);}});
for(const [stream,parts]of Object.entries(logs))await writeFile(join(out,stream+'.log'),Buffer.concat(parts));
await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
