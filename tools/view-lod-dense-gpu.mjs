import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildViewLodDenseFixture} from './helpers/view-lod-dense-fixture.mjs';
import {runTerrainStorageProbe} from './helpers/terrain-storage-probe-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
const[dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination);
if(child==='child'){
  const out=resolve(destination);await mkdir(out);const f=await buildViewLodDenseFixture();
  const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  await save('source.wgsl',f.source);await save('rays.bin',f.input);await save('uniforms.bin',f.uniforms);await save('metadata.json',f.metadata);
  const result=await runTerrainStorageProbe(resolve(dawn),{...f,entryPoint:'qaDenseTerrainImage'});
  await save('actual.bin',result.bytes);await save('diagnostics.json',result.diagnostics);
  await save('execution.json',{adapter:result.adapter,errors:result.errors,ordinaryAccepted:false});
}else{
  const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput:(n,b)=>logs[n].push(b)});
  for(const[n,parts]of Object.entries(logs))await writeFile(join(out,n+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
