import { open, readFile, writeFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import {starHashIdentity} from './specular-star-hash-identity.mjs';

const [planPath, capturePath, output] = process.argv.slice(2);
if (!output || process.argv.length!==5) throw Error('Usage: build-specular-star-hash-plan.mjs PLAN CAPTURE NEW_OUTPUT');
const context=vm.createContext({window:{}});
for (const name of ['wgsl-module-selector.js','ray-stars.js']) {
  vm.runInContext(await readFile(new URL(`../shaders/webgpu/${name}`,import.meta.url),'utf8'),context,{timeout:1000});
}
const chunk=context.window.EngineShaderChunks.webgpuRay.createRayStarsWGSL();
const candidate=context.window.EngineWgslModuleSelector.functionRange(chunk,'starHash').text;
if (candidate.length>4096) throw Error('Candidate hash budget exceeded');
const plan=JSON.parse(await readFile(planPath,'utf8'));
if (plan.schemaVersion!==1 || plan.kind!=='specular-stage-probe-plan') throw Error('Original stage plan required');
const file=await open(capturePath,'r');let metadata;
try{
  const header=Buffer.alloc(16);if((await file.read(header,0,16,0)).bytesRead!==16||header.toString('ascii',0,8)!=='AIRSPC01')throw Error('Capture header missing');
  const length=header.readUInt32LE(8);if(!length||length>16*1024*1024)throw Error('Capture metadata budget');
  const bytes=Buffer.alloc(length);if((await file.read(bytes,0,length,16)).bytesRead!==length)throw Error('Capture metadata truncated');
  metadata=JSON.parse(bytes.toString('utf8'));
}finally{await file.close();}
const stages=metadata.manifest?.stages?.filter(stage=>stage.id==='specularSolarLighting');
if(stages?.length!==1)throw Error('One captured Solar stage required');
const request={...plan,skyHashCandidate:candidate,skyOriginalSource:stages[0].code};
const shaderIdentity=starHashIdentity(request);
await writeFile(output,JSON.stringify(request,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({output,candidateSha256:createHash('sha256').update(candidate).digest('hex'),shaderIdentity}));
