import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {createFrameUniformReadProjection} from '../engine/render/frame-uniform-read-projection.mjs';

export async function audit(out){
  await mkdir(out);
  const h=await loadRayTransport('direct'),ray=h.manifest.createRuntimeRaySourceProvider(h.ray);
  const options={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:false,
    lineLighting:true,globalRelief:true,cloudTransport:false,reliefSourceCapability:'point-pair-v3-v4'};
  const records=[];
  for(const dryWaterSource of [false,true]){
    const stages=[];
    for(const [id,root]of [['trace','traceMain'],['atmosphere','atmosphereMain']]){
      const source=h.manifest.buildRayPassWGSL(ray,id,{...options,dryWaterSource});
      const name=(dryWaterSource?'dry':'canonical')+'-'+id+'.wgsl';
      await writeFile(join(out,name),source);stages.push({source,roots:[root]});
      records.push({dryWaterSource,id,name,chars:source.length,sha256:createHash('sha256').update(source).digest('hex'),
        waterWaves:source.includes('fn waterWaveSample(')});
    }
    const p=createFrameUniformReadProjection(stages,h.window.EngineWgslModuleSelector);
    await writeFile(join(out,(dryWaterSource?'dry':'canonical')+'-projection.json'),JSON.stringify({wordCount:p.wordCount,words:p.words},null,2));
  }
  for(const path of ['engine/render/frame-uniform-read-projection.mjs','shaders/webgpu/ray-water.js','shaders/webgpu/ray-scene.js','shaders/webgpu/ray-pass-manifest.js','tools/audit-dry-water-source.mjs'])
    await writeFile(join(out,'source-'+path.replaceAll('/','__')),await readFile(path));
  const report={records,options,defaultActivated:false,gpuExecuted:false,
    scope:'Assembled actual-source dependency audit only; not actual RHI source-bank identity, pipeline cost, image or FPS acceptance'};
  await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));return report;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  audit(process.argv[2]).then(report=>console.log(JSON.stringify(report))).catch(error=>{console.error(error);process.exitCode=1;});
