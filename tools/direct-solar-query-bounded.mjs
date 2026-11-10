import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

const [dawn,destination,variant='solar']=process.argv.slice(2);
assert.ok(dawn&&destination,'Expected Dawn module and fresh output directory');
assert.ok(['solar','combined','local-combined','directional-combined','directional-cost','directional-depth','directional-demand','directional-init-cost','directional-storage-cost','directional-phase-cost','directional-segment-cost','default-segment-cost','default-parameter-cost','default-overview-cost','default-regional-cost'].includes(variant),'Explicit solar/combined variant required');
const out=resolve(destination),logs={stdout:[],stderr:[]};
await mkdir(out);
const result=await runOwnedProcess(process.execPath,
  [fileURLToPath(new URL('./direct-shadow-frame-gpu.mjs',import.meta.url)),resolve(dawn),join(out,'probe'),variant],
  {deadlineMs:300000,onOutput(stream,data){logs[stream].push(data);}});
for(const [stream,data]of Object.entries(logs))await writeFile(join(out,stream+'.log'),Buffer.concat(data));
await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
