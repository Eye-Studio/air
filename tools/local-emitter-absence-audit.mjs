import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {buildLocalEmitterAbsenceSource} from '../shaders/webgpu/local-emitter-absence-source.mjs';

const [rootArg,outArg,validatorArg]=process.argv.slice(2);
assert.ok(rootArg&&outArg,'Usage: <source checkout> <new output directory> [Naga executable]');
const root=resolve(rootArg),out=resolve(outArg),validator=validatorArg?resolve(validatorArg):null;
await mkdir(out);
const save=(name,value)=>writeFile(join(out,name),typeof value==='string'?value:JSON.stringify(value,null,2),{flag:'wx'});
const sha=source=>createHash('sha256').update(source).digest('hex');
await save('transform.mjs',await readFile(new URL('../shaders/webgpu/local-emitter-absence-source.mjs',import.meta.url),'utf8'));
const {loadRayTransport}=await import(pathToFileURL(join(root,'tests/helpers/ray-transport.mjs')));
const records=[];
for(const kind of ['direct','specular','glass','glossy'])for(const wet of [false,true]){
  const h=await loadRayTransport(kind),selector=h.window.EngineWgslModuleSelector;
  const params={maxSpheres:32,worldGeometry:true,orbitalGeometry:false,primaryWater:wet,
    lineLighting:true,globalRelief:true,cloudTransport:false,proPrimarySkyMiss:true,
    reliefDirectionalBounds:!wet,solarParentDirectionalBounds:!wet,
    reliefSourceCapability:wet?'full':'point-pair-v3-v4',cooperativeAtmosphere:false};
  const build='build'+kind[0].toUpperCase()+kind.slice(1)+'TransportWGSL';
  const graph=h.manifest[build](h.manifest.createRuntimeRaySourceProvider(h.ray),params);
  let affected=0;
  for(const [file,source]of Object.entries(graph.files)){
    if(!/\bfn\s+shade(?:Local)?Internal\s*\(/.test(source))continue;
    affected++;
    const name=`${kind}-${wet?'wet':'dry'}-${file.replace('.wgsl','')}`;
    const candidate=buildLocalEmitterAbsenceSource(source,selector,
      {entryPoint:graph.manifest.entryPoint,headlamp:false,lineLights:false});
    assert.notEqual(candidate,source);
    assert.equal(buildLocalEmitterAbsenceSource(source,selector,
      {entryPoint:graph.manifest.entryPoint,headlamp:true,lineLights:true}),source);
    await save(name+'-original.wgsl',source);await save(name+'-absent.wgsl',candidate);
    let passed=null;
    if(validator){
      const result=spawnSync(validator,[],{input:candidate,encoding:'utf8',timeout:30000,windowsHide:true});
      await save(name+'-naga.json',{status:result.status,error:result.error?String(result.error):null,
        stdout:result.stdout,stderr:result.stderr});
      passed=result.status===0&&!result.error;assert.equal(passed,true,name+' Naga validation');
    }
    records.push({name,kind,wet,file,params,originalSha256:sha(source),absentSha256:sha(candidate),
      originalBytes:Buffer.byteLength(source),absentBytes:Buffer.byteLength(candidate),nagaPassed:passed});
  }
  assert.ok(affected>0,'Every transport must expose its actual local-light closure: '+kind);
}
await save('report.json',{records,defaultActivated:false,
  scope:'Actual generated source inventory and optional Naga only, not GPU execution or compilation/FPS acceptance'});
console.log(JSON.stringify({modules:records.length,records:records.map(({name,originalBytes,absentBytes,nagaPassed})=>({name,originalBytes,absentBytes,nagaPassed}))}));
