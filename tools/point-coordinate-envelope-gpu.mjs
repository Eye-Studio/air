import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {boundPointRayCoordinates} from '../engine/world/point-ray-coordinate-envelope.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {buildHeightEnvelope} from '../engine/world/height-envelope.mjs';

async function run(dawn,capture,out){
  assert.ok(process.env.AIR_POINT_SAMPLE_VALUES===undefined||['0','1'].includes(process.env.AIR_POINT_SAMPLE_VALUES));
  const valueMode=process.env.AIR_POINT_SAMPLE_VALUES==='1';
  const valueBuilder=valueMode?(await import('../engine/world/point-grid-value-envelope.mjs')).boundPointGridValues:null;
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const read=n=>readFile(join(capture,'probe',n)),field=await read('global-relief.bin'),records=await read('query-samples-sun-0-horizon.bin');
  const data=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length)),d=data[15],camera=data[d+37];
  const frames=[data.slice(d+4,d+36),data.slice(camera+4,camera+36)],contexts=[],cases=[];
  const offsets=[data[d+2],data[camera+2]],grids=valueMode?offsets.map((offset,i)=>buildHeightEnvelope({data:data.subarray(offset,offset+frames[i][7]*frames[i][11]),width:frames[i][7],height:frames[i][11]})):[];
  function add(frame,origin,direction,t0,t1,name,gridIndex=0){
    const bound=boundPointRayCoordinates({frame,origin,direction,t0,t1}),id=contexts.length;
    contexts.push({name,frame:[...frame],origin,direction,t0,t1,bound,
      ...(valueMode?{dataOffset:offsets[gridIndex],valueBound:valueBuilder({grid:grids[gridIndex],coordinates:bound,blendCells:frame[15]})}:{})});
    for(const alpha of [0,.13,.5,.81,1])cases.push({context:id,t:Math.fround(t0+(t1-t0)*alpha)});
  }
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259){
    const origin=[0,4,8].map(k=>records.readFloatLE(i+k)),direction=[16,20,24].map(k=>records.readFloatLE(i+k));
    for(let f=0;f<2;f++)for(const[t0,t1]of [[.01,100],[.01,1000],[1000,2000],[100000,101000],...(valueMode?[[5000,6000],[10000,11000]]:[])])add(frames[f],origin,direction,t0,t1,`ray${i/128}-frame${f}`,f);
  }
  const toy=new Float32Array([0,0,6371000,6371000,1,0,0,513,0,1,0,513,0,0,1,32,256,256,10000,-10000,0,1,0,100,0,0,0,0,1,3855,0,0]);
  add(toy,[0,200,6371002],[0,0,0],0,1,'zero-angle-unknown');add(toy,[100,200,-6371000],[0,0,0],0,1,'behind-unknown');
  if(valueMode){
    add(toy,[Math.fround(6371000*Math.tan(-.024)),Math.fround(6371000*Math.tan(.024)),6371000],[0,0,0],0,1,'transition-control');
    add(toy,[Math.fround(6371000*Math.tan(-.0256)),100000,6371000],[1000,0,0],0,1,'support-crossing-control');
  }
  const input=new Float32Array(cases.length*44);
  cases.forEach((c,i)=>{const r=contexts[c.context];input.set([...r.frame,...r.origin,0,...r.direction,0,c.t,valueMode?r.dataOffset:0,0,0],i*44);});
  const plain=(await read('budget-candidate-atmosphere.wgsl')).toString(),window={};
  vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const fn=window.EngineWgslModuleSelector.functionRange(plain,'pointHeightCoordinate').text,struct=plain.match(/struct PointHeightFrame \{[\s\S]*?\n\}/)[0];
  const sampling=valueMode?window.EngineWgslModuleSelector.functionRange(plain,'pointHeightSample').text:'';
  const code=`${struct}\n${fn}\n${sampling}
struct Case { frame:PointHeightFrame,ro:vec4f,rd:vec4f,sampleTime:vec4f, }
@group(0) @binding(0) var<storage,read> cases:array<Case>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
${valueMode?'@group(0) @binding(18) var<storage,read> globalRelief:array<f32>;':''}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${cases.length}u){return;}let c=cases[gid.x];
  let coordinate=pointHeightCoordinate(c.frame,c.ro.xyz+c.rd.xyz*c.sampleTime.x);
  outputs[gid.x]=${valueMode?'vec4f(coordinate,pointHeightSample(u32(c.sampleTime.y),c.frame,coordinate))':'vec4f(coordinate,c.sampleTime.x,1.0)'};
}`;
  await save('contexts.json',contexts);await save('cases.json',cases);await save('input.bin',Buffer.from(input.buffer));await save('shader.wgsl',code);
  for(const name of ['point-ray-coordinate-envelope.mjs','f32-coordinate-interval.mjs','height-envelope.mjs'])await save(name,(await readFile(new URL('../engine/world/'+name,import.meta.url))).toString());
  if(valueMode)for(const name of ['point-grid-value-envelope.mjs','height-f32-envelope.mjs'])await save(name,(await readFile(new URL('../engine/world/'+name,import.meta.url))).toString());
  await save('driver-source.mjs',(await readFile(fileURLToPath(import.meta.url))).toString());
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  const report={passed:false,errors:[],contexts:contexts.length,cases:cases.length,fieldSha256:createHash('sha256').update(field).digest('hex'),scope:'Point-coordinate arithmetic model/sample coverage only; no parent ERP, weights, altitude, ray pruning or FPS acceptance'};
  if(valueMode){report.valueMode=true;report.scope='Point-grid interpolation/weight models only; no parent ERP, actor mask, altitude, ray pruning or FPS acceptance';}
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice(),resources=[],own=r=>(resources.push(r),r);let closing=false;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');let scope=true;
    try{
      const ib=own(device.createBuffer({size:input.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(ib,0,input);
      const output=own(device.createBuffer({size:cases.length*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(cases.length*4).fill(0x7fc00000));
      const rb=own(device.createBuffer({size:cases.length*16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      let relief;if(valueMode){const capacity=20635844;assert.ok(field.length<=capacity);relief=own(device.createBuffer({size:capacity,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(relief,0,field);report.fieldBinding={packetBytes:field.length,bindingBytes:capacity,provenance:'Selected-source inferred capacity, not observed readback'};}
      const module=device.createShaderModule({code}),info=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',info);assert.ok(!info.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}}),group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:ib}},{binding:1,resource:{buffer:output}},...(valueMode?[{binding:18,resource:{buffer:relief}}]:[])]});
      const e=device.createCommandEncoder(),p=e.beginComputePass();p.setPipeline(pipeline);p.setBindGroup(0,group);p.dispatchWorkgroups(Math.ceil(cases.length/64));p.end();e.copyBufferToBuffer(output,0,rb,0,cases.length*16);device.queue.submit([e.finish()]);
      await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('actual.bin',actual);
      let bounded=0,unknown=0;for(let i=0;i<cases.length;i++){
        const c=cases[i],b=contexts[c.context].bound,x=actual.readFloatLE(i*16),y=actual.readFloatLE(i*16+4);assert.ok(Number.isFinite(x)&&Number.isFinite(y));
        if(b.status!=='unknown'){
          assert.ok(b.x.min<=x&&x<=b.x.max&&b.y.min<=y&&y<=b.y.max,'Coordinate enclosure '+i);
          assert.ok(b.texels.x0<=Math.floor(x)&&b.texels.x1>Math.floor(x)+1&&b.texels.y0<=Math.floor(y)&&b.texels.y1>Math.floor(y)+1);
        }
        if(valueMode){const v=contexts[c.context].valueBound,h=actual.readFloatLE(i*16+8),w=actual.readFloatLE(i*16+12);assert.ok(Number.isFinite(h)&&Number.isFinite(w));
          if(v.status==='unknown'){unknown++;continue;}bounded++;assert.ok(v.height.min<=h&&h<=v.height.max&&v.weight.min<=w&&w<=v.weight.max,'Point sample enclosure '+i);
        }else{assert.equal(actual.readFloatLE(i*16+8),c.t);assert.equal(actual.readFloatLE(i*16+12),1);if(b.status==='unknown')unknown++;else bounded++;}
      }
      assert.ok(bounded>0&&unknown>0);report.boundedSamples=bounded;report.unknownSamples=unknown;
      if(valueMode){
        const transition=contexts.findIndex(c=>c.name==='transition-control'),crossing=contexts.findIndex(c=>c.name==='support-crossing-control');
        assert.equal(contexts[transition].valueBound.status,'bounded');assert.equal(contexts[crossing].valueBound.status,'unknown');
        for(let k=0;k<5;k++){const w=actual.readFloatLE((transition*5+k)*16+12);assert.ok(w>0&&w<1,'Active transition witness');}
        let realOutside=0;for(let i=0;i<cases.length;i++){
          const c=contexts[cases[i].context],x=actual.readFloatLE(i*16),y=actual.readFloatLE(i*16+4);
          if(c.name.startsWith('ray')&&(x<0||y<0||x>c.frame[7]-1||y>c.frame[11]-1)){
            assert.equal(actual.readFloatLE(i*16+8),0);assert.equal(actual.readFloatLE(i*16+12),0);realOutside++;
          }
        }
        assert.ok(realOutside>0,'Actual outside-support zero witness');
      }
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope){scope=false;report.validationError=(await device.popErrorScope())?.message??null;}for(const r of resources.reverse())r.destroy();report.resourcesDestroyed=resources.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,capture,out,child]=process.argv.slice(2);assert.ok(dawn&&capture&&out);
if(child==='child')await run(resolve(dawn),resolve(capture),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(capture),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}
