import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {buildAdaptiveReliefRhiPatch} from './helpers/adaptive-relief-rhi-patch.mjs';
const [directory,output]=process.argv.slice(2),root=resolve(directory);
const metadata=JSON.parse(await readFile(join(root,'fixture.json'))),settings=JSON.parse(await readFile(join(root,'input-settings.json')));
const raw=await readFile(join(root,'global-relief.bin')),packet=new Float32Array(Uint8Array.from(raw).buffer),u=new Float32Array(124);
const vec=p=>[p.x,p.y,p.z];u.set(vec(settings.view.camPos),4);u.set(vec(settings.view.bodyCenter),56);
u[59]=settings.view.cameraHeight;u[89]=settings.frame.gravityBodyRadius??metadata.radius;u.set(vec(settings.view.camForward),72);
let report;
try{
  const result=buildAdaptiveReliefRhiPatch({frame:u,metadata,scene:{relief:packet,metadata:{origin:metadata.origin}}});
  report={preparationAccepted:true,metadata:result.metadata};
}catch(e){report={preparationAccepted:false,error:String(e?.message??e),preparation:e?.cause,
  scope:'CPU-only exact retained full-RHI source/view; no GPU rerun.'};}
await writeFile(resolve(output),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report));
