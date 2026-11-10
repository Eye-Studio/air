import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {setImmediate as tick} from 'node:timers/promises';
import {PNG} from 'pngjs';
import {spawn} from 'node:child_process';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {buildRocketPadProfileFixture} from './helpers/rocket-pad-profile-fixture.mjs';
import {createPointProfileFetch} from './helpers/point-profile-fetch.mjs';
import {rocketRhiFrameInput} from './helpers/rocket-rhi-frame-input.mjs';
import {createRocketRigidLayer} from '../engine/game/rocket-rigid-layer.mjs';
import {createRocketFlightRuntime} from '../engine/game/rocket-flight-runtime.mjs';
import init,{RocketFlight} from '../assets/physics/rocket-flight/rocket-flight.js';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';
import {rocketViewSweep} from './helpers/rocket-view-sweep.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
async function run(dawn,destination,sourceRoot,origin){
  for(const key of ['AIR_ROCKET_LOCAL_SHADOW_QUERIES','AIR_ROCKET_HEADLAMP','AIR_ROCKET_LIGHT_TRANSITIONS','AIR_ROCKET_PAIRED','AIR_ROCKET_VIEW_SWEEP'])
    assert.ok(process.env[key]===undefined||['0','1'].includes(process.env[key]),'Strict '+key);
  const localShadowQueries=process.env.AIR_ROCKET_LOCAL_SHADOW_QUERIES==='1';
  const headlamp=process.env.AIR_ROCKET_HEADLAMP==='1';
  const lightTransitions=process.env.AIR_ROCKET_LIGHT_TRANSITIONS==='1';
  const paired=process.env.AIR_ROCKET_PAIRED==='1';
  const viewSweep=process.env.AIR_ROCKET_VIEW_SWEEP==='1';
  assert.ok(!viewSweep||!paired,'Keep view attribution separate from paired schedule cost');
  assert.ok(!paired||headlamp,'Paired cohorts require the headlamp preset');
  assert.ok(!lightTransitions||headlamp,'Transition controls require the headlamp cohort');
  const out=resolve(destination);await mkdir(out);
  const save=(name,data)=>writeFile(join(out,name),typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data,null,2),{flag:'wx'});
  const progress=data=>writeFile(join(out,'progress.json'),JSON.stringify(data,null,2));
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const {loadHeadlessRhiHost}=await import('./helpers/headless-rhi-host.mjs');
  const fixture=await buildRocketPadProfileFixture({pointFetch:createPointProfileFetch(origin)});
  const input=rocketRhiFrameInput(fixture),errors=[],diagnostics=[],samples=[],stages=[],images=[],cpu=[],counters=[];
  if(headlamp)Object.assign(input.frame,{playerLightPos:{...input.view.camPos},playerLightDir:{...input.view.camForward},
    playerLightIntensity:25,playerLightColor:{r:1,g:.9,b:.75}});
  let device,rawDevice,closing=false,canvasTexture,rhi,layer,runtime;
  const counts={buffers:0,textures:0,writeBufferCalls:0,writeBufferBytes:0,writeTextureCalls:0};
  const root=resolve(sourceRoot),assetInputs=[];
  const fileFetch=async url=>{
    const p=resolve(root,String(url).replace(/^\//,''));assert.ok(p.startsWith(root+sep),'Local asset path');
    const b=await readFile(p);assetInputs.push({path:String(url),bytes:b.length,sha256:sha(b)});
    return new Response(b,{headers:{'Content-Type':/\.png$/i.test(p)?'image/png':'image/jpeg'}});
  };
  class ResizeCanvas {
    constructor(width,height){this.width=width;this.height=height;}
    getContext(kind){assert.equal(kind,'2d');return {drawImage:bitmap=>{this.sourceEncoded=bitmap.sourceEncoded;assert.ok(this.sourceEncoded,'Encoded resize input');}};}
  }
  const createImageBitmap=async blob=>{
    const b=blob instanceof ResizeCanvas?blob.sourceEncoded:Buffer.from(await blob.arrayBuffer());
    let decoded;
    if(b[0]===137)decoded=PNG.sync.read(b);
    else{
      // Native decode avoids jpeg-js's >1.5GiB working set for the real 16K map.
      let dimensions;
      for(let p=2;p<b.length-8;){assert.equal(b[p],255,'JPEG marker');const marker=b[p+1],size=b.readUInt16BE(p+2);
        if([192,193,194].includes(marker)){dimensions={height:b.readUInt16BE(p+5),width:b.readUInt16BE(p+7)};break;}p+=2+size;}
      assert.ok(dimensions&&dimensions.width*dimensions.height<=140*1024*1024,'Bounded JPEG dimensions');
      const sourceDimensions=dimensions;
      if(blob instanceof ResizeCanvas)dimensions={width:blob.width,height:blob.height};
      const expected=dimensions.width*dimensions.height*4;
      const data=await new Promise((resolve,reject)=>{
        const resize=blob instanceof ResizeCanvas?['-vf',`scale=${dimensions.width}:${dimensions.height}:flags=lanczos`]:[];
        const child=spawn('ffmpeg',['-hide_banner','-loglevel','error','-threads','1','-i','pipe:0',...resize,'-f','rawvideo','-pix_fmt','rgba','pipe:1'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
        const timer=setTimeout(()=>child.kill(),30000);
        const chunks=[],messages=[];let length=0,overflow=false;
        child.stdout.on('data',c=>{length+=c.length;if(length>expected){overflow=true;child.kill();}else chunks.push(c);});
        child.stderr.on('data',c=>messages.push(c));child.on('error',e=>{clearTimeout(timer);reject(e);});child.stdin.on('error',()=>{});
        child.on('close',code=>{clearTimeout(timer);code||overflow||length!==expected?reject(Error('Native JPEG decode failed: '+Buffer.concat(messages).toString())):resolve(Buffer.concat(chunks,length));});
        child.stdin.end(b);
      });decoded={...dimensions,data,sourceDimensions};
    }
    return {...decoded,sourceEncoded:b,close(){this.data=null;this.sourceEncoded=null;}};
  };
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const gpuPort={getPreferredCanvasFormat:()=>'rgba8unorm',requestAdapter:async()=>({
      features:adapter.features,limits:adapter.limits,info:adapter.info,
      async requestDevice(desc){
        rawDevice=await adapter.requestDevice(desc);
        rawDevice.addEventListener('uncapturederror',e=>errors.push(e.error.message));
        rawDevice.lost.then(i=>{if(!closing||i.reason!=='destroyed')errors.push('device lost: '+i.message);});
        const queue=new Proxy(rawDevice.queue,{get(q,k){
          if(k==='copyExternalImageToTexture')return (src,dst,size)=>{
            let data=src.source.data;assert.ok(data,'Decoded RGBA image required');
            const w=src.source.width,h=src.source.height;
            if(src.flipY){const flipped=new Uint8Array(data.length);for(let y=0;y<h;y++)flipped.set(data.subarray(y*w*4,(y+1)*w*4),(h-1-y)*w*4);data=flipped;}
            counts.writeTextureCalls++;q.writeTexture(dst,data,{bytesPerRow:w*4,rowsPerImage:h},size);
          };
          if(k==='writeBuffer')return (...args)=>{counts.writeBufferCalls++;const d=args[2],unit=ArrayBuffer.isView(d)?d.BYTES_PER_ELEMENT:1;
            counts.writeBufferBytes+=args[4]===undefined?d.byteLength-(args[3]??0)*unit:unit*args[4];return q.writeBuffer(...args);};
          const v=q[k];return typeof v==='function'?v.bind(q):v;
        }});
        device=new Proxy(rawDevice,{get(d,k){if(k==='queue')return queue;
          if(k==='createTexture'||k==='createBuffer')return (...args)=>{counts[k==='createTexture'?'textures':'buffers']++;return d[k](...args);};
          const v=d[k];return typeof v==='function'?v.bind(d):v;}});return device;
      }} )};
    const canvas={width:1024,height:640,getContext(kind){assert.equal(kind,'webgpu');return {
      configure(){if(canvasTexture)canvasTexture.destroy();canvasTexture=device.createTexture({label:'headless-final-display',size:[canvas.width,canvas.height],format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});},
      unconfigure(){canvasTexture?.destroy();canvasTexture=null;},getCurrentTexture(){return canvasTexture;}};}};
    const hostConsole={...console,warn(...args){diagnostics.push(args.map(String).join(' '));console.warn(...args);}};
    const host=await loadHeadlessRhiHost({gpu:gpuPort,sourceRoot:root,globals:{...api.globals,fetch:fileFetch,createImageBitmap,OffscreenCanvas:ResizeCanvas,
      performance,console:hostConsole,URLSearchParams,AbortController,URL,Blob,Response,setTimeout,clearTimeout,
      location:{search:'?framePerf=1&gpuPassPerf=1',hostname:'localhost'}}});
    if(localShadowQueries)assert.equal(typeof host.window.EngineDirectShadowQueryBuilder?.createShadowQueryDirectTransport,'function');
    host.window.EngineFramePerf={setGpuTimingCapability(value){stages.push({timing:value});},noteGpuSample(value){samples.push(value);}};
    await save('source-provenance.json',host.provenance);
    for(const p of ['tools/rocket-rhi-frame-gpu.mjs','tools/helpers/rocket-rhi-frame-input.mjs',
      'tools/helpers/headless-rhi-host.mjs','tools/helpers/current-earth-surface-fixture.mjs','tools/helpers/rocket-view-sweep.mjs'])
      await save('source-'+p.replaceAll('/','__'),await readFile(new URL('../'+p,import.meta.url)));
    await save('global-relief.bin',Buffer.from(fixture.scene.relief.buffer,fixture.scene.relief.byteOffset,fixture.scene.relief.byteLength));
    await save('fixture.json',fixture.metadata);await save('input-settings.json',{frame:input.frame,view:input.view,mission:input.mission,
      localShadowQueries,headlamp,lightTransitions,
      scope:'Authored pad preset, not captured browser settings; steady idle, no smoke; display1024x640/render512x320'});
    await progress({stage:'construct',errors});
    const rhiOptions={...fixture.metadata.params,reliefSourceCapability:'single-point-v3',reliefSourcePolicy:'adaptive',
        localShadowQueries,
        primaryTransmission:false,primaryWater:false,orbitalGeometry:false,cloudTransport:false,layeredDof:false,
        groundTextureURL:'assets/earth_bmng_august_16384.jpg',nightTextureURL:'assets/earth_black_marble_8192.jpg',
        initialSpecular:true,initialGlossy:false,initialIndirect:false,
        async onStage(label,work){stages.push({label,ms:performance.now()});await progress({stage:label,stages,errors,diagnostics});assert.equal(diagnostics.length,0,'Do not profile fallback textures');return work?.();}};
    try{
      rhi=await host.create(canvas,rhiOptions);
      rhi.uploadGlobalRelief(fixture.scene.relief);rhi.resize(1024,640,512,320);
      await rhi.ensureReflectionPasses({skipGlossy:true,skipIndirect:true,skipSpecular:false});
      await save('prepared-status.json',{core:rhi.getCoreCompilationStatus(),reflection:rhi.getReflectionCompilationStatus(),gpuTiming:rhi.getFrameGpuTimingStatus()});
      assert.equal(rhi.getReflectionCompilationStatus().base,'ready','Do not time a reflection preview');
      const meshPath=input.mission.render.mesh,meshBytes=await readFile(join(root,meshPath));
      await save('mesh-input.json',{path:meshPath,bytes:meshBytes.length,sha256:sha(meshBytes)});
      const mesh=await rhi.uploadRigidMesh(JSON.parse(meshBytes).meshes[0],{colorURL:input.mission.render.texture,flipY:true});
      await init({module_or_path:await readFile(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
      const m=input.mission,xyz=a=>({x:a[0],y:a[1],z:a[2]});
      runtime=createRocketFlightRuntime({RocketFlight,body:m.body,state:m.state,components:m.components,aerodynamics:m.aerodynamics,
        orientation:{right:xyz(m.right),forward:xyz(m.forward),up:xyz(m.up)}});
      const makeLayer=mesh=>createRocketRigidLayer({mesh,bodyCenter:fixture.scene.body.center,bodyRadius:fixture.scene.body.radius,getFlight:()=>runtime.snapshot(),
        makeViewProjection(view,fov,aspect){const result=new Float32Array(16);host.window.EngineCharacterMath.mat4ViewProjRayMatch(result,view.camRight,view.camUp,view.camForward,fov,aspect,1,.1,1e7);return result;}});
      layer=makeLayer(mesh);
      let submittedFrames=0;
      const awaitSamples=async()=>{
        const deadline=performance.now()+2000;
        while(samples.length<submittedFrames&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,1));
        assert.equal(samples.length,submittedFrames,'Every submitted frame must retain its timing sample');
      };
      const draw=async(includeRigid,record=false)=>{
        const frame={...input.frame},snapshot=layer.captureFrame(),before={...counts},t=performance.now();
        try{rhi.beginFrame(frame);rhi.setScene(input.packet);rhi.drawView(input.view);
          if(includeRigid)rhi.drawRigidSurfaces(snapshot.createForView(input.view,frame),{x:0,y:0,width:512,height:320},input.view);
          rhi.finishView();rhi.endFrame();submittedFrames++;snapshot.commit();
        }catch(e){await save('frame-failure.json',{message:e.message,stack:e.stack});snapshot.discard();rhi.abortFrame?.();throw e;}
        const submitMs=performance.now()-t;await rhi.waitForGpu();await tick();
        if(record){cpu.push({submitMs,fencedMs:performance.now()-t});counters.push(Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,v-before[k]])));}
      };
      for(let i=0;i<40;i++){await draw(true,i>=12);if(i%8===0)await progress({stage:'frames',completed:i+1,samples:samples.length,errors});}
      await save('timings.json',{gpu:samples,cpu,counters,stages,errors,diagnostics});
      const capture=async name=>{
        const bytesPerRow=canvas.width*4,read=device.createBuffer({size:bytesPerRow*canvas.height,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
        try{const encoder=device.createCommandEncoder();encoder.copyTextureToBuffer({texture:canvasTexture},{buffer:read,bytesPerRow},[canvas.width,canvas.height]);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
          const b=Buffer.from(read.getMappedRange()).subarray(0);const image=Buffer.from(b);read.unmap();await save(name+'.rgba',image);
          await save(name+'.png',PNG.sync.write({width:canvas.width,height:canvas.height,data:image}));images.push({name,sha256:sha(image)});return image;
        }finally{read.destroy();}
      };
      await draw(true);const on=await capture('rigid-on');await draw(false);const off=await capture('rigid-off');
      if(headlamp){input.frame.playerLightIntensity=0;await draw(true);await capture('light-off');}
      if(lightTransitions){
        const m=fixture.scene.metadata,target=fixture.metadata.target;
        const point=(e,h,n)=>target.map((v,k)=>v+m.east[k]*e+m.up[k]*h+m.north[k]*n);
        input.packet.lineLightP0=new Float32Array(24);input.packet.lineLightP1=new Float32Array(24);
        input.packet.lineLightMeta=new Float32Array(16);input.packet.lineLightColors=new Float32Array(24);
        for(let i=0;i<8;i++){const a=point((i%4-1.5)*30,30,Math.floor(i/4)*50-25);
          input.packet.lineLightP0.set(a,i*3);input.packet.lineLightP1.set(a.map((v,k)=>v+m.east[k]*10),i*3);
          input.packet.lineLightMeta.set([.2,20],i*2);input.packet.lineLightColors.set([1,.8,.55],i*3);}
        const cases=[[8,0,25],[0,0,0],[4,0,25],[8,3,25],[0,3,25],[4,1,25],[8,0,25],
          [4,2,0],[4,2.5,0],[4,2.75,0]];
        await save('transition-settings.json',{cases,packet:Object.fromEntries(['lineLightP0','lineLightP1','lineLightMeta','lineLightColors'].map(k=>[k,[...input.packet[k]]]))});
        for(const [i,[count,mode,power]]of cases.entries()){
          input.packet.lineLightCount=count;input.frame.shadowMethod=mode;input.frame.playerLightIntensity=power;
          await draw(true);await draw(true);await capture('transition-'+i);
        }
        input.packet.lineLightCount=0;input.frame.shadowMethod=0;input.frame.playerLightIntensity=0;
        const gpuStart=samples.length,cpuStart=cpu.length,counterStart=counters.length;
        for(let i=0;i<40;i++)await draw(true,i>=12);
        await save('idle-timings.json',{gpu:samples.slice(gpuStart),cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),
          state:{lineCount:0,shadowMode:0,headlampIntensity:0},errors,diagnostics});
        await capture('idle-final');
      }
      if(viewSweep){
        const original={...input.view},states=[];
        const [x,y,z]=input.mission.forward;
        for(const c of rocketViewSweep(original,{x,y,z})){
          await awaitSamples();Object.assign(input.view,c.view);
          const start=samples.length,cpuStart=cpu.length,counterStart=counters.length;
          for(let i=0;i<40;i++)await draw(true,i>=12);
          await awaitSamples();await capture('view-'+c.name);
          states.push({name:c.name,pitch:c.pitch,view:{...input.view},gpu:samples.slice(start),
            cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),image:images.at(-1)});
          await progress({stage:'view-sweep',states:states.length,errors,diagnostics});
        }
        Object.assign(input.view,original);
        await save('view-sweep.json',{schema:1,states,errors,diagnostics});
      }
      if(paired){
        const sequence=[false,true,true,false,false,true],cohorts=[];
        for(const [index,queries]of sequence.entries()){
          await awaitSamples();layer.dispose();await rhi.dispose();rhi=null;
          rhi=await host.create(canvas,{...rhiOptions,localShadowQueries:queries});
          rhi.uploadGlobalRelief(fixture.scene.relief);rhi.resize(1024,640,512,320);
          await rhi.ensureReflectionPasses({skipGlossy:true,skipIndirect:true,skipSpecular:false});
          const mesh=await rhi.uploadRigidMesh(JSON.parse(meshBytes).meshes[0],{colorURL:input.mission.render.texture,flipY:true});
          layer=makeLayer(mesh);
          const ready={core:rhi.getCoreCompilationStatus(),reflection:rhi.getReflectionCompilationStatus(),gpuTiming:rhi.getFrameGpuTimingStatus()};
          assert.equal(ready.core.state,'ready');assert.equal(ready.reflection.base,'ready');
          const states=[];
          for(const name of ['lit','idle']){
            input.packet.lineLightCount=0;input.frame.shadowMethod=0;input.frame.playerLightIntensity=name==='lit'?25:0;
            await awaitSamples();const gpuStart=samples.length,cpuStart=cpu.length,counterStart=counters.length;
            for(let i=0;i<40;i++)await draw(true,i>=12);
            await awaitSamples();await capture(`paired-${index}-${name}`);
            states.push({name,gpu:samples.slice(gpuStart),cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),image:images.at(-1)});
          }
          cohorts.push({index,localShadowQueries:queries,ready,states});
          await save('paired-cohort-'+index+'.json',cohorts.at(-1));
          await progress({stage:'paired',cohorts:cohorts.length,errors,diagnostics});
        }
        await save('paired.json',{schema:1,sequence,cohorts,errors,diagnostics});
      }
      let changed=0,energy=0;for(let i=0;i<on.length;i+=4){energy+=on[i]+on[i+1]+on[i+2];if(on[i]!==off[i]||on[i+1]!==off[i+1]||on[i+2]!==off[i+2])changed++;}
      await save('witness.json',{changed,energy,images,errors,diagnostics});assert.ok(changed>100,'Actual rocket rigid image witness');assert.ok(energy>canvas.width*canvas.height,'Nonblack final scene');assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
      await save('report.json',{passed:true,adapter:Object.fromEntries(['vendor','architecture','device','description','isFallbackAdapter'].map(k=>[k,adapter.info[k]])),images,changed,energy,assets:assetInputs,
        gpu:summarizeMs(samples.slice(12,40).map(x=>x.gpuFrameMs)),cpuSubmit:summarizeMs(cpu.slice(0,28).map(x=>x.submitMs)),
        scope:'Production RHI full frame to offscreen final display, real v3/mesh/atlases; no browser RAF/UI/streaming/ordinary-FPS qualification'});
      console.log(JSON.stringify({passed:true,samples:samples.length,changed,errors}));
    }finally{
      await save('final-progress.json',{stages,assets:assetInputs,errors,diagnostics,samples,counters,cpu});
      layer?.dispose();runtime?.dispose();closing=true;try{await rhi?.dispose();}finally{rawDevice?.destroy();}
    }
  });
}
const [dawn,destination,sourceRoot,origin,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination,sourceRoot,origin);
else{
  assert.ok(dawn&&destination&&sourceRoot&&origin,'Dawn, output, source checkout, HTTPS point origin required');
  const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const result=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),resolve(sourceRoot),origin,'child'],
    {deadlineMs:480000,onOutput(name,data){logs[name].push(data);}});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
}
