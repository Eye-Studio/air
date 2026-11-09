import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
const [dawn,capture,id,destination]=process.argv.slice(2),out=resolve(destination);
assert.match(id,/^(lit|unlit)-[A-Za-z]+$/);await mkdir(out,{recursive:true});
const source=await readFile(join(capture,id+'.wgsl'),'utf8'),descriptor=JSON.parse(await readFile(join(capture,id+'.json'),'utf8'));
await writeFile(join(out,'executed.wgsl'),source);await writeFile(join(out,'request.json'),JSON.stringify(descriptor,null,2));
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
const report={id,compileOnly:true,image:false,sha256:createHash('sha256').update(source).digest('hex'),phases:[],errors:[]};
await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
 const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
 report.adapter=Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]]));
 await writeFile(join(out,'adapter.json'),JSON.stringify(report.adapter,null,2));
 const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:8}});
 device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
 let closing=false,expired=false;
 const lost=device.lost.then(info=>{if(!closing)report.errors.push('Device lost: '+info.message);});
 const timer=setTimeout(()=>{expired=true;closing=true;console.error('60s compilation deadline; no further pipeline admission');
  report.passed=false;report.deadlineExpired=true;
  void writeFile(join(out,'deadline.json'),JSON.stringify(report,null,2));device.destroy();},60000);
 async function phase(name,work){console.log('start '+name);await writeFile(join(out,'progress.json'),JSON.stringify({id,phase:name}));
  const start=performance.now(),value=await work();report.phases.push({name,ms:performance.now()-start});
  await writeFile(join(out,'phases.json'),JSON.stringify(report.phases,null,2));console.log(JSON.stringify(report.phases.at(-1)));return value;}
 try{
  device.pushErrorScope('validation');
  const module=await phase('module',async()=>{const m=device.createShaderModule({code:source,label:id});
   const info=await m.getCompilationInfo();report.diagnostics=info.messages.map(m=>({type:m.type,message:m.message}));
   assert.deepEqual(report.diagnostics.filter(m=>m.type==='error'),[]);return m;});
  assert.ok(!expired);
  await phase('pipeline',()=>device.createComputePipelineAsync({layout:device.createPipelineLayout({
   bindGroupLayouts:descriptor.bindGroups.map(g=>device.createBindGroupLayout(g))}),compute:{module,entryPoint:descriptor.entryPoint}}));
  assert.ok(!expired,'Compiler exceeded deadline');assert.equal(await device.popErrorScope(),null);assert.deepEqual(report.errors,[]);
  report.passed=true;
 }catch(error){report.passed=false;report.error=String(error.stack);process.exitCode=1;}
 finally{clearTimeout(timer);closing=true;device.destroy();await lost;report.deadlineExpired=expired;
  await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));}
});
console.log(JSON.stringify(report));
