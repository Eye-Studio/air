import { createCharacterPosePass } from '../rhi/character-pose-pass.mjs';
import { createCharacterGeometryPass } from '../rhi/character-geometry-pass.mjs';
import { packCharacterGpuGeometryMetadata } from '../engine/character/gpu-geometry-packet.mjs';
import { packCharacterGpuSupportUniform } from '../engine/character/gpu-support-packet.mjs';
import { packetsFromProbeCase } from './character-pose-owner.mjs';

const assert=(value,message)=>{if(!value)throw Error(message);};
const identity=()=>Float32Array.of(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1);
const unit=v=>{const d=Math.hypot(...v);return v.map(x=>x/d);};
const SIZE=320;
const images=new Map();
export function halfValue(word){
  const sign=word&0x8000?-1:1,exp=(word>>>10)&31,mant=word&1023;
  return exp===31?(mant?NaN:sign*Infinity):sign*(exp?1+mant/1024:mant/1024)*2**(exp?exp-15:-14);
}
const cameraInput=(c,revision,eye)=>{
  const input=packetsFromProbeCase(c,revision),p=input.supportPacket.params;
  const model=p.slice(0,16);for(let i=0;i<3;i++)model[12+i]=Math.fround(model[12+i]-eye[i]);
  input.supportPacket=packCharacterGpuSupportUniform({revision,modelMatrix:model,up:{x:0,y:1,z:0},
    targetFootHeight:Math.fround(p[19]-eye[1]),vertexCount:input.framePacket.vertexCount,
    vertexCapacity:input.framePacket.vertexCapacity,headlampIndex:input.supportPacket.headlampIndex,
    grounded:true,normalOffset:p[28]});
  return input;
};
const cpuState=(c,previous,uvs,eye,view,motionValid)=>{
  const n=c.expected.length/8,positions=new Float32Array(n*3),normals=new Float32Array(n*3),prevPositions=new Float32Array(n*3);
  for(let i=0;i<n;i++)for(let j=0;j<3;j++){
    positions[i*3+j]=c.expected[i*8+j];normals[i*3+j]=c.expected[i*8+4+j];
    prevPositions[i*3+j]=(motionValid?previous:c).expected[i*8+j];
  }
  const model=Float32Array.from(c.support.expected.slice(c.support.groups*4,c.support.groups*4+16));
  const pm=Float32Array.from((motionValid?previous:c).support.expected.slice(previous.support.groups*4,previous.support.groups*4+16));
  for(let i=0;i<3;i++){model[12+i]-=eye[i];pm[12+i]-=eye[i];}
  return {positions,normals,prevPositions,uvs,modelMatrix:model,prevModelMatrix:pm,
    viewProjMatrix:view,prevViewProjMatrix:view,motionValid};
};

function show(id,bytes){
  const data=bytes.slice();for(let i=3;i<data.length;i+=4)data[i]=255;
  document.getElementById(id).getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data),SIZE,SIZE),0,0);
}

export async function runRasterQa(){
  images.clear();for(const id of ['front','low','above'])document.getElementById(id).disabled=true;
  const adapter=await navigator.gpu.requestAdapter();assert(adapter,'WebGPU adapter missing');
  const device=await adapter.requestDevice(),errors=[],buffers=[],textures=[],results=[];
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
  const alloc=(size,usage)=>{const b=device.createBuffer({size,usage});buffers.push(b);return b;};
  const texture=format=>{const t=device.createTexture({size:[SIZE,SIZE],format,
    usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC|GPUTextureUsage.TEXTURE_BINDING});textures.push(t);return t;};
  const load=async url=>{const response=await fetch(url);assert(response.ok,`${url}: ${response.status}`);return response;};
  let pose,geometry,raster,active=null;
  try{
    const sources=[];
    for(const file of ['character-skinning','character-support','character-geometry-pack','character-geometry-consumers']){
      sources.push(await (await load(`../shaders/compute/${file}.wgsl`)).text());
    }
    pose=await createCharacterPosePass(device,{skinningSource:sources[0],supportSource:sources[1],maxSlots:2});
    geometry=await createCharacterGeometryPass(device,{source:sources[2],consumerSource:sources[3],maxSlots:1});
    const fixtures=[];
    for(const mode of ['idle','running','jumping'])fixtures.push(await (await load(`../.air-agents/evidence/character-geometry-browser-20261011/authored-${mode}.json`)).json());
    const uvs=Float32Array.from(fixtures[0].geometry_uvs),n=uvs.length/2;
    const bakedUv=new Float32Array(await (await load('../assets/character/baked-v5/uv.bin')).arrayBuffer());
    assert(n===65691&&uvs.every((v,i)=>v===bakedUv[i]),'Baked/authored UV topology mismatch');
    const indices=new Uint32Array(await (await load('../assets/character/baked-v5/indices.bin')).arrayBuffer());
    assert(indices.length===284400&&indices.every(i=>i<n),'Authored index topology missing');
    const metadata=packCharacterGpuGeometryMetadata({revision:1,fullCount:n,compactCount:n,uvs,
      remaps:Uint32Array.from({length:n},(_,i)=>i)});
    device.pushErrorScope('validation');
    raster=await window.EngineCharacterPass.createWebGPUPass(device,'rgba8unorm',{gpuGeometryPass:geometry});
    const maps=await (await load('../engine/character/material-textures.json')).json();
    await raster.uploadMesh({vertexCount:n,sourceVertexCount:n,indexCount:indices.length,indices,gpuGeometryMetadata:metadata,
      textures:Object.fromEntries(['color','normal','metallic','roughness'].map(k=>[k,`../assets/character/textures/${maps[k]}`]))});
    const compileError=await device.popErrorScope();assert(!compileError,compileError?.message);
    const colors=[texture('rgba8unorm'),texture('rgba8unorm')],focus=[texture('rgba16float'),texture('rgba16float')],depth=texture('depth32float');
    // Separate zeroed focus input: depth0 disables scene occlusion for isolated mesh comparison.
    const sceneDepth=texture('rgba16float');raster.setSceneDepthView(sceneDepth.createView());
    raster.setSceneReflectionView(sceneDepth.createView());
    for(const settings of [
      {name:'idle/front',i:0,height:0,id:'front'},
      {name:'running/low',i:1,height:-.8,id:'low'},
      {name:'jumping/above',i:2,height:1.8,id:'above'},
      {name:'missing pack',i:0,height:0,omit:'character-geometry-pack'},
      {name:'missing finalize',i:0,height:0,omit:'character-geometry-finalize'},
      {name:'failed previous support',i:1,height:0,poisonPrevious:true},
    ]){
      const {i}=settings,c=fixtures[i].cases[0],prev=fixtures[Math.max(0,i-1)].cases[0];
      const model=c.support.expected.slice(c.support.groups*4,c.support.groups*4+16);
      const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
      for(let v=0;v<n;v++)for(let axis=0;axis<3;axis++){
        const x=model[axis]*c.expected[v*8]+model[4+axis]*c.expected[v*8+1]+model[8+axis]*c.expected[v*8+2]+model[12+axis];
        min[axis]=Math.min(min[axis],x);max[axis]=Math.max(max[axis],x);
      }
      const center=min.map((x,axis)=>(x+max[axis])/2),eye=[center[0],center[1]+settings.height,center[2]-4];
      const previousInput=cameraInput(prev,1,eye),input=cameraInput(c,2,eye),motionValid=i>0;
      const pe=device.createCommandEncoder(),prior=pose.encode(pe,previousInput);
      device.queue.submit([pe.finish()]);pose.afterSubmit(pe);
      const actual=device.createCommandEncoder();
      const encoder=settings.omit?{
        beginComputePass(desc){if(desc.label===settings.omit)return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};
          return actual.beginComputePass(desc);},
        copyBufferToBuffer(...args){return actual.copyBufferToBuffer(...args);},
        beginRenderPass(desc){return actual.beginRenderPass(desc);},
      }:actual;
      active=encoder;
      const current=pose.encode(encoder,input);
      if(settings.poisonPrevious){const patch=alloc(4,GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
        device.queue.writeBuffer(patch,0,Float32Array.of(1));
        encoder.copyBufferToBuffer(patch,0,prior.supportBuffer,prior.statusByteOffset,4);}
      const publication=geometry.encode(encoder,{current,previous:prior,metadata,indexCount:indices.length,motionValid});
      const forward=unit(center.map((v,axis)=>v-eye[axis])),right=unit([forward[2],0,-forward[0]]);
      const up=[forward[1]*right[2]-forward[2]*right[1],forward[2]*right[0]-forward[0]*right[2],forward[0]*right[1]-forward[1]*right[0]];
      const view=new Float32Array(16),xyz=v=>({x:v[0],y:v[1],z:v[2]});
      window.EngineCharacterMath.mat4ViewProjRayMatch(view,xyz(right),xyz(up),xyz(forward),55,1,1,.1,100);
      const baseline=cpuState(c,prev,uvs,eye,view,motionValid);
      const gpu={...baseline,gpuGeometry:publication};delete gpu.positions;delete gpu.normals;delete gpu.prevPositions;delete gpu.uvs;
      raster.beginFrame();
      for(let side=0;side<2;side++){
        const clear=actual.beginRenderPass({colorAttachments:[colors[side],focus[side]].map(t=>({view:t.createView(),
          clearValue:{r:.15,g:.13,b:.1,a:1},loadOp:'clear',storeOp:'store'}))});clear.end();
        raster.draw(encoder,colors[side].createView(),focus[side].createView(),side?baseline:gpu,
          {x:0,y:0,width:SIZE,height:SIZE},{sunDir:{x:0,y:1,z:0},ambient:.35,exposure:1,materialDebug:true},null,null,depth.createView());
      }
      const colorBytes=SIZE*SIZE*4,focusBytes=SIZE*SIZE*8,diagnosticOffset=colorBytes*2+focusBytes*2;
      const read=alloc(diagnosticOffset+132,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      for(let side=0;side<2;side++)actual.copyTextureToBuffer({texture:colors[side]},
        {buffer:read,offset:side*colorBytes,bytesPerRow:SIZE*4},[SIZE,SIZE]);
      for(let side=0;side<2;side++)actual.copyTextureToBuffer({texture:focus[side]},
        {buffer:read,offset:colorBytes*2+side*focusBytes,bytesPerRow:SIZE*8},[SIZE,SIZE]);
      actual.copyBufferToBuffer(publication.indirectBuffer,0,read,diagnosticOffset,20);
      actual.copyBufferToBuffer(publication.admissionBuffer,0,read,diagnosticOffset+20,16);
      actual.copyBufferToBuffer(current.supportBuffer,current.modelByteOffset,read,diagnosticOffset+36,96);
      device.queue.submit([actual.finish()]);pose.afterSubmit(encoder);geometry.afterSubmit(encoder);active=null;
      await read.mapAsync(GPUMapMode.READ);const bytes=new Uint8Array(read.getMappedRange().slice(0));read.unmap();
      const args=[...new Uint32Array(bytes.buffer,diagnosticOffset,5)],rejected=Boolean(settings.omit||settings.poisonPrevious);
      const admission=[...new Uint32Array(bytes.buffer,diagnosticOffset+20,4)],support=[...new Float32Array(bytes.buffer,diagnosticOffset+36,24)];
      assert(args[0]===(rejected?0:indices.length)&&args[1]===(rejected?0:1),
        `${settings.name} indirect ${args}; admission ${admission}; support ${support}; GPU errors ${errors}`);
      const a=bytes.slice(0,colorBytes),b=bytes.slice(colorBytes,colorBytes*2);
      let painted=0,whitePixels=0,maskDifferences=0,maxByteError=0,changedComponents=0;
      for(let p=0;p<colorBytes;p+=4){if(a[p+3]===0)painted++;if((a[p+3]===0)!==(b[p+3]===0))maskDifferences++;
        // Diagnostic target stores linear albedo, not display-transferred sRGB.
        if(a[p+3]===0&&Math.min(a[p],a[p+1],a[p+2])>100)whitePixels++;
        for(let ch=0;ch<3;ch++){const d=Math.abs(a[p+ch]-b[p+ch]);maxByteError=Math.max(maxByteError,d);if(d)changedComponents++;}}
      if(rejected)assert(painted===0,`${settings.name} rendered invalid mesh`);
      else{assert(painted>1000,`${settings.name} absent/small mesh ${painted}`);
        assert(whitePixels>100,`${settings.name} wrong/black suit atlas: ${whitePixels}/${painted}`);
        assert(maskDifferences<=16&&changedComponents<colorBytes*.01,`${settings.name} CPU/GPU image mismatch`);}
      const maxFocusError=[0,0,0,0];let movingPixels=0;
      if(!rejected){
        const af=new Uint16Array(bytes.buffer,colorBytes*2,focusBytes/2),bf=new Uint16Array(bytes.buffer,colorBytes*2+focusBytes,focusBytes/2);
        for(let p=0;p<colorBytes;p+=4)if(a[p+3]===0&&b[p+3]===0){
          for(let ch=0;ch<4;ch++){
            const av=halfValue(af[p+ch]),bv=halfValue(bf[p+ch]),difference=Math.abs(av-bv);
            assert(Number.isFinite(av)&&Number.isFinite(bv)&&difference<=.001+.001*Math.abs(bv),`${settings.name} depth/velocity channel${ch} ${av}/${bv}`);
            maxFocusError[ch]=Math.max(maxFocusError[ch],difference);
          }
          if(Math.hypot(halfValue(af[p+2]),halfValue(af[p+3]))>.01)movingPixels++;
        }
        assert(motionValid?movingPixels>100:movingPixels===0,`${settings.name} motion correspondence ${movingPixels}`);
      }
      results.push({name:settings.name,status:rejected?'DRAW_REJECTED':'PASS',painted,whitePixels,maskDifferences,maxByteError,changedComponents,
        maxFocusError,movingPixels,args});
      if(!rejected){images.set(settings.id,{gpu:a,cpu:b});document.getElementById(settings.id).disabled=false;
        if(settings.id==='front'){show('gpu',a);show('cpu',b);}}
      geometry.release(publication);pose.release(current);pose.release(prior);
      await pose.retireStatic(input.staticPacket);await pose.retireStatic(previousInput.staticPacket);
    }
    await geometry.dispose();await pose.dispose();await device.queue.onSubmittedWorkDone();
    assert(errors.length===0,errors.join('\n'));
    return {status:'PASS',adapter:{vendor:adapter.info.vendor,architecture:adapter.info.architecture},results,errors,
      resources:geometry.resourceState,scope:'Actual game raster adapter/materials and GPU draw gating; NOT game-loop/BVH/optics/history/M4/FPS acceptance'};
  }finally{
    if(active){try{geometry?.abort(active);}catch{}try{pose?.abort(active);}catch{}}
    raster?.dispose();await geometry?.dispose();await pose?.dispose();
    for(const b of buffers)b.destroy();for(const t of textures)t.destroy();device.destroy();
  }
}

if(typeof document!=='undefined')document.getElementById('run')?.addEventListener('click',async()=>{
  const button=document.getElementById('run'),output=document.getElementById('result');button.disabled=true;
  output.textContent='Running actual skin/support/geometry/indirect/material raster...';
  try{output.textContent=JSON.stringify(await runRasterQa(),null,2);}catch(e){output.textContent=`FAIL\n${e.stack}`;console.error(e);}
  finally{button.disabled=false;}
});
if(typeof document!=='undefined')for(const id of ['front','low','above'])document.getElementById(id)?.addEventListener('click',()=>{
  const pair=images.get(id);if(pair){show('gpu',pair.gpu);show('cpu',pair.cpu);}
});
