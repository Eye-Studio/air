import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const [rootArg,outputArg,validatorArg,packedBytesArg]=process.argv.slice(2);
assert.ok(rootArg&&outputArg&&validatorArg,'Usage: <source checkout> <new output directory> <Naga executable>');
const root=resolve(rootArg),output=resolve(outputArg),validator=resolve(validatorArg);
const sha=b=>createHash('sha256').update(b).digest('hex');
await mkdir(output);
const {loadRayTransport}=await import(pathToFileURL(join(root,'tests/helpers/ray-transport.mjs')));
const specializer=await readFile(join(root,'shaders/webgpu/local-shadow-method.js'),'utf8');
await writeFile(join(output,'local-shadow-method.js'),specializer,{flag:'wx'});
const packedBytes=packedBytesArg===undefined?null:Number(packedBytesArg);
const packedBuilder=packedBytes===null?null:(await import('../shaders/webgpu/character-shadow-packed-read.mjs')).buildCharacterShadowPackedRead;
if(packedBuilder)await writeFile(join(output,'character-shadow-packed-read.mjs'),await readFile(new URL('../shaders/webgpu/character-shadow-packed-read.mjs',import.meta.url)),{flag:'wx'});
const records=[];
for(const kind of ['direct','specular']){
  const h=await loadRayTransport(kind);vm.runInNewContext(specializer,{window:h.window});
  for(const wet of [false,true]){
    const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:wet,lineLighting:true,
      globalRelief:true,cloudTransport:false,proPrimarySkyMiss:true,reliefDirectionalBounds:!wet,
      solarParentDirectionalBounds:!wet,reliefSourceCapability:wet?'full':'point-pair-v3-v4',cooperativeAtmosphere:false};
    const provider=h.manifest.createRuntimeRaySourceProvider(h.ray);
    const graph=h.manifest[kind==='direct'?'buildDirectTransportWGSL':'buildSpecularTransportWGSL'](provider,params);
    const original=graph.files[kind+'-lighting.wgsl'];
    for(const method of [0,.5,2,2.5,3]){
      const specialized=h.window.EngineLocalShadowMethod.specialize(original,method,kind+'Main');
      const code=packedBuilder?packedBuilder(specialized,{entryPoint:kind+'Main',storageBytes:packedBytes,
        selector:h.window.EngineWgslModuleSelector,canonicalCharacterSource:h.ray.createRayCharacterWGSL()}):specialized;
      const name=`${kind}-${wet?'wet':'dry'}-${method}`;
      await writeFile(join(output,name+'.wgsl'),code,{flag:'wx'});
      const result=spawnSync(validator,[],{input:code,encoding:'utf8',timeout:30000,windowsHide:true});
      await writeFile(join(output,name+'.log'),JSON.stringify({status:result.status,signal:result.signal,
        error:result.error?String(result.error):null,stdout:result.stdout,stderr:result.stderr},null,2),{flag:'wx'});
      const row={name,kind,wet,method,originalSha256:sha(original),sha256:sha(code),bytes:Buffer.byteLength(code),passed:result.status===0&&!result.error};
      records.push(row);assert.equal(row.passed,true,name+' Naga failed');
    }
  }
}
const report={passed:true,records,packedStorageBytes:packedBytes,specializerSha256:sha(specializer),scope:'WGSL Naga matrix only; no GPU pipeline, frame, performance or native runtime acceptance'};
await writeFile(join(output,'report.json'),JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify({passed:true,count:records.length,specializerSha256:report.specializerSha256}));
