import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
const [dawn,destination]=process.argv.slice(2);assert.ok(dawn&&destination);
const out=resolve(destination);await mkdir(out);await mkdir(join(out,'reference'));
const bytes=await readFile(new URL('../docs/evidence/direct-sky-queries-20261110/qualification.zip',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(bytes),'5168b7111b04e5272954b15a1a3ca599f70cab441465549a35659e896a48369e');
const blobs=unzipSync(bytes),index=JSON.parse(Buffer.from(blobs['index.json']));
for(const [key,pin]of Object.entries(index.entries))if(key.startsWith('positive/')){
  const name=key.slice(9);assert.ok(name&&!name.includes('/')&&!name.includes('\\')&&!name.includes('..'));
  const data=Buffer.from(blobs['blobs/'+pin.sha256]);assert.equal(data.length,pin.bytes);assert.equal(sha(data),pin.sha256);
  await writeFile(join(out,'reference',name),data,{flag:'wx'});
}
const logs={stdout:[],stderr:[]};
const result=await runOwnedProcess(process.execPath,[fileURLToPath(new URL('./direct-sky-query-gpu.mjs',import.meta.url)),
  resolve(dawn),join(out,'probe'),join(out,'reference'),'storage'],
  {deadlineMs:300000,onOutput(stream,data){logs[stream].push(data);}});
for(const [stream,data]of Object.entries(logs))await writeFile(join(out,stream+'.log'),Buffer.concat(data));
await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
