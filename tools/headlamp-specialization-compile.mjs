import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {specializeHeadlampShadow} from '../shaders/webgpu/headlamp-shadow-specialization.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

const [dawn,out]=process.argv.slice(2);
assert.ok(dawn&&out,'Dawn module and fresh output directory required');
await mkdir(out);
const save=(n,v)=>writeFile(join(out,n),typeof v==='string'?v:JSON.stringify(v,null,2),{flag:'wx'});
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false,dryWaterSource:true};
const graph=h.manifest.buildDirectTransportWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),params);
const original=graph.files['direct-lighting.wgsl'];
const variants=[['canonical',original],['analytic',specializeHeadlampShadow(original,selector,{mode:'analytic'})]];
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice(),rows=[],errors=[];let closing=false;
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
  device.lost.then(i=>{if(!closing)errors.push(i.message);});
  const watchdog=setTimeout(()=>device.destroy(),300000);
  try{
    for(const [role,source]of variants){
      const code=selector.selectStageModuleSource(source,'directMain');await save(role+'.wgsl',code);
      await save(role+'-started.json',{at:new Date().toISOString()});
      device.pushErrorScope('validation');const started=performance.now();
      const module=device.createShaderModule({label:'headlamp-'+role,code});
      const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
      assert.ok(!messages.some(m=>m.type==='error'));
      const moduleReadyMs=performance.now()-started;
      await device.createComputePipelineAsync({label:'headlamp-'+role,layout:'auto',compute:{module,entryPoint:'directMain'}});
      const readyMs=performance.now()-started,error=await device.popErrorScope();assert.equal(error,null,error?.message);
      const row={role,moduleReadyMs,readyMs,bytes:Buffer.byteLength(code),sha256:createHash('sha256').update(code).digest('hex'),messages};
      rows.push(row);await save(role+'-result.json',row);
    }
    assert.deepEqual(errors,[]);
    await save('result.json',{rows,errors,params,adapter:adapter.info,
      scope:'Single canonical-then-analytic D3D12 automatic-layout pipeline readiness observation. No draw, image equivalence, cold-cache guarantee, balanced compiler benchmark or ordinary startup acceptance.'});
  }finally{clearTimeout(watchdog);closing=true;device.destroy();}
});
