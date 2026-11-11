import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {WIDTH,selectedFixture,seedWGSL,stageWGSL,cpuReferences,display} from './helpers/stellar-storage-fixture.mjs';

// Explicit invocation only. No browser, background retries or production edits.
const [dawn,destination,selected='.air-agents/indirect-release-20261109']=process.argv.slice(2);
if(!dawn||!destination)throw Error('Usage: node tools/stellar-storage-gpu.mjs <dawn/index.js> <fresh-output-directory> [selected-root]');
const out=resolve(destination);await mkdir(out);
const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
const report={schema:1,selected:resolve(selected),scope:'Isolated radiometric-v2 vacuum stellar storage; not orbital game, browser or native-window validation',
  exposures:[1,160],width:WIDTH,errors:[],snapshots:{},comparisons:{},passed:false};
const deadline=setTimeout(()=>{console.error('Owned stellar fixture exceeded 90 seconds; no retry');process.exit(124);},90000);
try {
  const fixture=await selectedFixture(resolve(selected));
  await save('source-identity.json',{revision:fixture.revision,hashes:fixture.hashes});
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});
    assert.ok(adapter&&!adapter.info.isFallbackAdapter,'Hardware adapter required');
    report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture,device:adapter.info.device,description:adapter.info.description};
    const device=await adapter.requestDevice(),owned=[],own=x=>(owned.push(x),x);
    let closing=false;
    const lost=device.lost.then(info=>{if(!closing)report.errors.push('Device lost: '+info.message);});
    device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    const buffer=()=>own(device.createBuffer({size:WIDTH*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}));
    const texture=()=>own(device.createTexture({size:[WIDTH,1],format:'rgba16float',
      usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC}));
    const snapshots={};
    async function dispatch(label,code,entries) {
      await save(label+'.wgsl',code);
      const module=device.createShaderModule({label,code});
      const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,lineNum:m.lineNum,linePos:m.linePos}));
      await save(label+'-compilation.json',messages);
      const errors=messages.filter(m=>m.type==='error');assert.deepEqual(errors,[]);
      const pipeline=await device.createComputePipelineAsync({label,layout:'auto',compute:{module,entryPoint:'main'}});
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(1);pass.end();device.queue.submit([encoder.finish()]);
    }
    async function readBuffer(label,source) {
      const read=own(device.createBuffer({size:WIDTH*16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      const encoder=device.createCommandEncoder();encoder.copyBufferToBuffer(source,0,read,0,WIDTH*16);device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();
      const values=Array.from(new Float32Array(bytes.buffer,bytes.byteOffset,WIDTH*4));
      assert.ok(values.every(Number.isFinite),label+' finite');await save(label+'.f32.bin',bytes);
      snapshots[label]=values;report.snapshots[label]={min:Math.min(...values.filter((_,i)=>i%4!==3)),
        max:Math.max(...values.filter((_,i)=>i%4!==3)),nonzeroRGB:values.filter((v,i)=>i%4!==3&&v>0).length};return values;
    }
    async function readTexture(label,tex,tone=false) {
      const output=buffer();await dispatch(label,stageWGSL('read',tone?fixture.display:''),[
        {binding:0,resource:tex.createView()},{binding:2,resource:{buffer:output}}]);
      return readBuffer(label,output);
    }
    async function rawHalf(label,tex) {
      const read=own(device.createBuffer({size:256,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      const encoder=device.createCommandEncoder();encoder.copyTextureToBuffer({texture:tex},{buffer:read,bytesPerRow:256},[WIDTH,1]);
      device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
      const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();await save(label+'.f16.bin',bytes);
    }
    try {
      device.pushErrorScope('validation');
      const raw=buffer(),directions=buffer(),initial=texture();
      await dispatch('seed',seedWGSL(fixture),[{binding:0,resource:{buffer:raw}},
        {binding:1,resource:initial.createView()},{binding:2,resource:{buffer:directions}}]);
      const values=await readBuffer('f32-raw',raw),rays=await readBuffer('directions',directions);
      for(let p=0;p<WIDTH;p++){
        assert.equal(rays[p*4+3],1,'Star center search succeeded');
        assert.ok(Math.abs(Math.hypot(...rays.slice(p*4,p*4+3))-1)<1e-5);
        if(p%2)assert.deepEqual(values.slice(p*4,p*4+3),[0,0,0]);
        else assert.ok(Math.min(...values.slice(p*4,p*4+3))>1e-6,'Known bright nonzero center');
      }
      await readTexture('half-stored',initial);await rawHalf('half-stored',initial);
      const copied=texture();await dispatch('copy',stageWGSL('copy'),[
        {binding:0,resource:initial.createView()},{binding:2,resource:copied.createView()}]);
      await readTexture('half-copied',copied);await rawHalf('half-copied',copied);
      const filtered=texture(),sampler=device.createSampler({minFilter:'linear',magFilter:'linear',addressModeU:'clamp-to-edge'});
      await dispatch('filter',stageWGSL('filter'),[{binding:0,resource:copied.createView()},
        {binding:1,resource:sampler},{binding:2,resource:filtered.createView()}]);
      await readTexture('half-filtered',filtered);await rawHalf('half-filtered',filtered);
      for(const exposure of [1,160]) {
        const exposed=texture();await dispatch('expose-'+exposure,stageWGSL('expose','',exposure),[
          {binding:0,resource:filtered.createView()},{binding:2,resource:exposed.createView()}]);
        await readTexture('half-exposed-'+exposure,exposed);await rawHalf('half-exposed-'+exposure,exposed);
        await readTexture('half-display-'+exposure,exposed,true);
        // F32 buffer control follows the same interpolation and exposure math,
        // without a half conversion. Half path above uses real linear sampling.
        const control=buffer(),controlCode=`${fixture.display}
@group(0) @binding(0) var<storage,read> raw:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> result:array<vec4f>;
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=32u){return;}
 let color=(raw[id.x].rgb*0.75+raw[min(id.x+1u,31u)].rgb*0.25)*${exposure}.0;
 result[id.x]=vec4f(displayTransfer(color),1.0);
}`;
        await dispatch('f32-control-'+exposure,controlCode,[{binding:0,resource:{buffer:raw}},{binding:1,resource:{buffer:control}}]);
        const controlValues=await readBuffer('f32-display-'+exposure,control);
        const references={preserve:cpuReferences(values,exposure),ftz:cpuReferences(values,exposure,true)};
        await save('cpu-references-'+exposure+'.json',references);
        const maxError=(a,b)=>Math.max(...a.map((v,i)=>Math.abs(v-b[i])));
        const actual=snapshots['half-display-'+exposure];
        report.comparisons[exposure]={preserveMaxError:maxError(actual,references.preserve.display),
          ftzMaxError:maxError(actual,references.ftz.display),f32DisplayMaxError:maxError(actual,controlValues),
          display8bitMax:Math.max(...actual.filter((_,i)=>i%4!==3).map(v=>Math.round(v*255)))};
        for(const [snapshot,key] of [['half-stored','stored'],['half-copied','copied'],
          ['half-filtered','filtered'],['half-exposed-'+exposure,'exposed']]) {
          report.comparisons[exposure][snapshot]={
            preserveMaxError:maxError(snapshots[snapshot],references.preserve[key]),
            ftzMaxError:maxError(snapshots[snapshot],references.ftz[key])};
        }
        for(let i=0;i<values.length;i++)if(i%4!==3){
          const p=Math.floor(i/4),next=Math.min(p+1,WIDTH-1)*4+i%4;
          assert.ok(Math.abs(controlValues[i]-display((values[i]*.75+values[next]*.25)*exposure))<2e-6,'F32 control matches CPU');
        }
        assert.equal(actual.at(-4),0,'Clamped last star-free control stays zero');
        assert.ok(Math.min(report.comparisons[exposure].preserveMaxError,report.comparisons[exposure].ftzMaxError)<2e-4,
          'Actual path must agree with a declared preservation/FTZ reference, not assume preservation');
      }
      await save('snapshots.json',snapshots);
      assert.equal(await device.popErrorScope(),null);assert.deepEqual(report.errors,[]);report.passed=true;
    } finally {
      await device.queue.onSubmittedWorkDone();for(const resource of owned.reverse())resource.destroy();
      report.destroyedResources=owned.length;closing=true;device.destroy();await lost;
    }
    assert.deepEqual(report.errors,[]);
  });
} catch(error) { report.errors.push(error.stack||String(error));process.exitCode=1; }
finally {clearTimeout(deadline);await save('report.json',report);console.log(JSON.stringify(report));}
