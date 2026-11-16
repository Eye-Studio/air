import {mkdir,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {hoistReliefWindowSeparation} from '../shaders/webgpu/relief-window-separation-hoist.mjs';
const [out,validator]=process.argv.slice(2);
if(!out||!validator||!isAbsolute(out)||!isAbsolute(validator))throw Error('Absolute NEW output and validator required');
await mkdir(out);
const h=await loadRayTransport('direct'),records=[];
for(const lineLighting of [false,true]){
  const graph=h.manifest.buildDirectTransportWGSL(h.ray,{maxSpheres:32,worldGeometry:true,
    globalRelief:true,lineLighting,primaryWater:false});
  for(const [name,source]of Object.entries(graph.files)){
    if(!source.includes('fn intersectGlobalReliefDistance('))continue;
    const changed=hoistReliefWindowSeparation(source,h.builder.functionRange);
    const code=h.window.EngineWgslModuleSelector.selectStageModuleSource(changed,'directMain');
    const file=`${lineLighting?'lines':'single'}-${name}`;
    await writeFile(join(out,file),code,{flag:'wx'});
    const result=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
    if(result.error||result.status!==0)throw result.error??Error(result.stderr||result.stdout);
    records.push({file,status:result.status,stdout:result.stdout,bytes:Buffer.byteLength(code),
      sha256:createHash('sha256').update(code).digest('hex')});
  }
}
await writeFile(join(out,'validation.json'),JSON.stringify({records,gpuExecuted:false,runtimeActivated:false},null,2),{flag:'wx'});
console.log(JSON.stringify({validated:records.length,gpuExecuted:false}));
