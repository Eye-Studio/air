import {createComponentCapsGpu,COMPONENT_CAP_BYTES} from '../rhi/liquid-component-caps-gpu.mjs';
import {createMassCapDrop,massCapVolume} from '../engine/water/mass-cap-drop.mjs';
const report={phase:'initializing',errors:[],cases:[]},owned=[];
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
let device,owner,stopped=null,intentional=false;
const fail=e=>{if(stopped)return;stopped=e;report.phase='failed';report.failure=e.message;show();device?.destroy();};
const alive=()=>{if(stopped)throw stopped;};
const watchdog=setTimeout(()=>fail(Error('component cap GPU timeout')),45000);
try{
  const adapter=await navigator.gpu?.requestAdapter();alive();if(!adapter)throw Error('WebGPU unavailable');
  device=await adapter.requestDevice();alive();report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  void device.lost.then(info=>{if(!intentional)fail(Error(info.message));});
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);fail(e.error);});
  const sources=[];
  for(const name of ['liquid-mass-cap','liquid-component-caps']){
    const r=await fetch(`../shaders/compute/${name}.wgsl`,{cache:'no-store'});alive();
    if(!r.ok)throw Error(`shader HTTP ${r.status}`);sources.push(await r.text());alive();
  }
  const source=sources.join('\n'),digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));alive();
  report.shaderHash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
  const raw=buffer(COMPONENT_CAP_BYTES,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
  const status=buffer(16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
  const readback=buffer(COMPONENT_CAP_BYTES*2+16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  let maxVolumeError=0;
  const run=async({label,volume=.008**3,floorY=0,points=[],flags=points.map(()=>1),poison,upstream=0,expectFail=false})=>{
    const volumeM3=Math.fround(volume),freeRadiusM=Math.fround(Math.cbrt(3*volumeM3/(4*Math.PI))),
      influenceM=Math.fround(Math.min(1,freeRadiusM*3)),count=points.length;
    owner=await createComponentCapsGpu(device,source,{floorY,volumeM3,freeRadiusM,influenceM});alive();
    const packet=new Float32Array(COMPONENT_CAP_BYTES/4),words=new Uint32Array(packet.buffer);
    const eligible=flags.reduce((n,v)=>n+v,0);words.set([1,count,eligible,0]);packet.set([.008,influenceM,freeRadiusM,8],4);
    points.forEach((p,i)=>packet.set([...p,flags[i]],(i+2)*4));poison?.(packet,words);
    const certificate=new Uint32Array([upstream,count,123,eligible]);
    device.queue.writeBuffer(raw,0,packet);device.queue.writeBuffer(status,0,certificate);
    const encoder=device.createCommandEncoder(),result=owner.encode(encoder,{components:raw,status,count});
    encoder.copyBufferToBuffer(result.candidate,0,readback,0,COMPONENT_CAP_BYTES);
    encoder.copyBufferToBuffer(raw,0,readback,COMPONENT_CAP_BYTES,COMPONENT_CAP_BYTES);
    encoder.copyBufferToBuffer(status,0,readback,COMPONENT_CAP_BYTES*2,16);
    device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);alive();
    const bytes=readback.getMappedRange().slice(0);readback.unmap();
    const actual=new Float32Array(bytes,0,packet.length),header=new Uint32Array(bytes,0,4),
      original=new Uint32Array(bytes,COMPONENT_CAP_BYTES,words.length),state=new Uint32Array(bytes,COMPONENT_CAP_BYTES*2,4);
    if(words.some((v,i)=>v!==original[i]))throw Error(`${label}: raw classifier packet mutated`);
    if(state[1]!==count||state[2]!==123||state[3]!==eligible)throw Error(`${label}: producer counters mutated`);
    if(expectFail){if(state[0]===0||header[0]===2)throw Error(`${label}: invalid candidate admitted`);}
    else{
      if(state[0]!==0||header[0]!==2||header[1]!==count||header[2]!==eligible||header[3]!==0)throw Error(`${label}: publication rejected`);
      if(actual[4]!==Math.fround(floorY)||actual[5]!==volumeM3||actual[6]!==freeRadiusM||actual[7]!==influenceM)throw Error(`${label}: cap metrics changed`);
      points.forEach((p,i)=>{
        const input=p.map(Math.fround),offset=(i+2)*4;
        if(input.some((v,k)=>actual[offset+k]!==v))throw Error(`${label}: center changed`);
        if(!flags[i]){if(actual[offset+3]!==0)throw Error(`${label}: connected component became cap`);return;}
        const drop=createMassCapDrop({center:input,floorY:Math.fround(floorY),volumeM3}),radius=actual[offset+3];
        const error=Math.abs(massCapVolume(radius,drop.height)/volumeM3-1);maxVolumeError=Math.max(maxVolumeError,error);
        if(error>2e-5||Math.abs(radius/drop.radiusM-1)>2e-5)throw Error(`${label}: mass/radius disagreement`);
      });
      if(!actual.slice((count+2)*4).every(v=>v===0))throw Error(`${label}: nonzero inactive tail`);
    }
    result.uniforms.forEach(b=>b.destroy());owner.destroy();owner=null;
    report.cases.push({label,count,eligible,rejected:state[0]!==0});show();
  };
  await run({label:'empty'});
  for(const volume of [1e-18,1e-12,.008**3,.001])for(const floorY of [0,1,-1]){
    await run({label:`mass ${volume} floor ${floorY}`,volume,floorY,
      points:[[0,floorY,0],[.1,floorY+.001,.2],[.3,floorY+1,.4]],flags:[1,1,0]});
  }
  await run({label:'full capacity',points:Array.from({length:8192},(_,i)=>[i/8192,.1,0]),flags:Array.from({length:8192},()=>0)});
  for(const [label,poison] of [
    ['bad version',(_,w)=>w[0]=2],['bad header count',(_,w)=>w[1]=0],
    ['bad eligibility',p=>p[11]=.5],['nan center',p=>p[8]=NaN],
    ['nan tail',p=>p[20]=NaN],['metric mismatch',p=>p[5]*=2],
  ])await run({label,points:[[0,.1,0]],poison,expectFail:true});
  await run({label:'below floor isolated',points:[[0,-.001,0]],expectFail:true});
  await run({label:'upstream failure',points:[[0,.1,0]],upstream:4,expectFail:true});
  report.phase='passed';report.maxIndependentVolumeError=maxVolumeError;
  report.scope='Actual candidate GPU generation, raw packet immutability and error admission; NOT optical integration or playable puddle/FPS acceptance';
}catch(e){report.phase='failed';report.failure=e.message;}
finally{clearTimeout(watchdog);intentional=true;owner?.destroy();device?.destroy();owned.forEach(b=>b.destroy());show();}
