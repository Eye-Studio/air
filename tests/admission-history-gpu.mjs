import '../shaders/webgpu/post.js';
import { createCharacterSkinPoseOwner, readCharacterSkinPose } from '../rhi/character-skin-pose.mjs';
import { createWaterFrameAdmissionPass } from '../rhi/water-frame-admission-pass.mjs';
import { WATER_FRAME_ADMISSION_WGSL } from '../engine/water/frame-admission.mjs';
import { admissionHistoryControls, POST_CONTROL_SHA256, COMPOSE_CONTROL_SHA256 } from './admission-history-sources.mjs';

const check = (ok, message) => { if (!ok) throw Error(message); };
const identity = () => Float32Array.from([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const shaBytes = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  bytes)), n => n.toString(16).padStart(2, '0')).join('');
const sha = text => shaBytes(new TextEncoder().encode(text));
const HALF = new Map([[0,0],[.25,0x3400],[.5,0x3800],[1,0x3c00],[2,0x4000],
  [4,0x4400],[8,0x4800],[16,0x4c00],[32,0x5000]]);
function half(n) {
  const sign = n & 0x8000 ? -1 : 1, e = n >>> 10 & 31, m = n & 1023;
  return sign * (e === 31 ? m ? NaN : Infinity : e === 0 ? m * 2 ** -24 : (1 + m / 1024) * 2 ** (e - 15));
}
function pack(values) { return Uint16Array.from(values, n => {
  if (Number.isNaN(n)) return 0x7e00;
  check(HALF.has(n), 'Unexpected fixture half value'); return HALF.get(n);
}); }

export async function runAdmissionHistoryRecovery(publish = () => {}) {
  const W = 64, H = 4, imageBytes = W * H * 8, readBytes = imageBytes * 2 + 420;
  const report = { state:'running', ok:false, scope:'Production post + combined GPU admission recovery; not game FPS',
    sources:{}, adapter:null, series:[], motionReferences:[], errors:[], validationErrors:[], uncapturedErrors:[], deviceLosses:[], retired:false };
  const buffers = [], textures = [], admissions = [], tokens = [];
  let device, owner, activeEncoder, activePose = false, scope = false, retiring = false;
  const deadline = performance.now() + 90000;
  const emit = () => publish(report);
  async function bounded(promise, label) {
    let timer;
    try { return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => { device?.destroy(); reject(Error('Timeout: '+label)); },
        Math.max(1, Math.min(retiring ? 5000 : 15000, deadline-performance.now())));
    })]); } finally { clearTimeout(timer); }
  }
  async function pop() {
    if (!scope) return; scope = false;
    const error = await bounded(device.popErrorScope(), 'validation scope');
    if (error) report.validationErrors.push(error.message);
  }
  function buffer(size, usage, label) {
    const b = device.createBuffer({size,usage,label}); buffers.push(b); return b;
  }
  function texture(width, height, label) {
    const t = device.createTexture({label,size:[width,height],format:'rgba16float',
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST});
    textures.push(t); return t;
  }
  const fill = (fn, width=W, height=H) => Float32Array.from({length:width*height*4}, (_, i) => fn(i%4, Math.floor(i/4)%width));
  const image = (name, views) => fill((c,x) => {
    if (c === 3) return 1;
    const width = W/views, view = Math.floor(x/width), local = x%width;
    const colors = name === 'A' ? [1,2,4] : name === 'D' ? [16,8,4] : [8,4,2];
    return local>=width/4 && local<width*3/4 ? colors[(c+view)%3] : 0;
  });
  function write(t, data, width=W, height=H) {
    device.queue.writeTexture({texture:t}, pack(data), {bytesPerRow:width*8}, [width,height]);
  }
  function difference(actual, expected) {
    let count=0;
    for(let i=0;i<actual.length;i++) if(i%4!==3 && actual[i]!==expected[i]) count++;
    return count;
  }
  try {
    const post = window.EngineShaderChunks.webgpuPost.createPostWGSL('rgba16float');
    const controls = admissionHistoryControls(post, WATER_FRAME_ADMISSION_WGSL.compose);
    report.sources = {post:await sha(post),compose:await sha(WATER_FRAME_ADMISSION_WGSL.compose),
      oldPost:await sha(controls.post),oldCompose:await sha(controls.compose)};
    check(report.sources.oldPost===POST_CONTROL_SHA256 && report.sources.oldCompose===COMPOSE_CONTROL_SHA256,
      'Pinned pre-fix control source drift');
    check(navigator.gpu, 'WebGPU unavailable');
    const adapter = await bounded(navigator.gpu.requestAdapter(), 'adapter'); check(adapter,'No adapter');
    report.adapter = Object.fromEntries(['vendor','architecture','device','description']
      .map(key=>[key,adapter.info?.[key]??null]));
    const requested = adapter.requestDevice({requiredLimits:{maxStorageBuffersPerShaderStage:5}});
    requested.then(value=>{if(retiring)value.destroy();},()=>{});
    device = await bounded(requested,'device');
    device.addEventListener('uncapturederror',event=>report.uncapturedErrors.push(event.error.message));
    device.lost.then(info=>{if(!retiring)report.deviceLosses.push({reason:info.reason,message:info.message});});
    device.pushErrorScope('validation'); scope=true;
    const pendingOwner=createCharacterSkinPoseOwner(device);
    pendingOwner.then(value=>{owner=value;if(retiring)value.dispose().catch(()=>{});},()=>{});
    owner=await bounded(pendingOwner,'pose owner');
    const layout=device.createBindGroupLayout({entries:[
      ...[0,3,4,5,6,7].map(binding=>({binding,visibility:4,texture:{sampleType:'unfilterable-float'}})),
      {binding:1,visibility:4,storageTexture:{access:'write-only',format:'rgba16float'}},
      {binding:2,visibility:4,buffer:{type:'uniform',minBindingSize:208}},
    ]});
    const pipelines={};
    for(const [name,code] of [['current',post],['old',controls.post]]) {
      const module=device.createShaderModule({label:'recovery-post-'+name,code});
      const errors=(await bounded(module.getCompilationInfo(),'post WGSL')).messages.filter(m=>m.type==='error');
      check(!errors.length,errors.map(m=>m.message).join('; '));
      pipelines[name]=await bounded(device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
        compute:{module,entryPoint:'postMain'}}),'post pipeline');
    }
    const source={boneCount:1,uvs:new Float32Array([.25,.5]),skinData:{vertexCount:1,
      bindPositions:new Float32Array([2,0,0]),bindNormals:new Float32Array([0,2,0]),
      skinIndices:new Uint32Array(4),skinWeights:new Float32Array([1,0,0,0])}};
    const staging=buffer(readBytes,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST,'recovery readback');
    const poison=buffer(readBytes,GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST,'recovery readback poison');
    device.queue.writeBuffer(poison,0,new Uint32Array(readBytes/4).fill(0x7fc00000));
    const empty=buffer(4,GPUBufferUsage.STORAGE,'generated frame empty status');
    const motionOutputs=new Map();
    const specs=[
      {name:'history-mono',kind:'history',views:1}, {name:'motion-mono',kind:'motion',views:1},
      {name:'history-stereo',kind:'history',views:2}, {name:'motion-stereo',kind:'motion',views:2},
      {name:'generated-recovery',kind:'generated',views:1},
      {name:'motion-old-post-reference',kind:'motion',views:1,oldPost:true,reference:true},
      {name:'motion-stereo-old-post-reference',kind:'motion',views:2,oldPost:true,reference:true},
      {name:'history-omit-prepare',kind:'history',views:1,omitPrepare:true},
      {name:'motion-omit-prepare',kind:'motion',views:1,omitPrepare:true},
      {name:'generated-old-post',kind:'generated',views:1,oldPost:true},
      {name:'generated-old-compose',kind:'generated',views:1,oldCompose:true},
    ];
    for(const spec of specs) {
      let substitutions=0;
      const facade=spec.oldCompose?new Proxy(device,{get(target,key){
        if(key==='createShaderModule')return descriptor=>{
          if(descriptor.label==='water-frame-compose') {
            check(descriptor.code===WATER_FRAME_ADMISSION_WGSL.compose,'Unexpected compose input'); substitutions++;
            return target.createShaderModule({...descriptor,code:controls.compose});
          }
          return target.createShaderModule(descriptor);
        };
        const value=Reflect.get(target,key,target); return typeof value==='function'?value.bind(target):value;
      }}):device;
      const pending=createWaterFrameAdmissionPass(facade,{bufferStatus:true});
      pending.then(value=>{admissions.push(value);if(retiring)value.dispose().catch(()=>{});},()=>{});
      const admission=await bounded(pending,'admission owner');
      check(substitutions===(spec.oldCompose?1:0),'Compose control coverage');
      const t=Object.fromEntries(['source','post','previous','accumulated','output','history','focus']
        .map(name=>[name,texture(W,H,spec.name+'-'+name)]));
      t.tile=texture(W/16,1,'velocity tile'); t.alt=texture(W/16,1,'velocity alternate');
      const ubos=Array.from({length:spec.views},()=>buffer(208,GPUBufferUsage.UNIFORM|GPUBufferUsage.STORAGE|
        GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC,'post parameters'));
      const row={...spec,frames:[],contrastFrames:[],ok:false};report.series.push(row);
      write(t.previous,fill(()=>0));write(t.accumulated,fill(()=>0));
      const names=spec.kind==='generated'?['A','B','G1','G2','C','D']:['A','B','C','D'];
      for(const name of names) {
        const generated=name.startsWith('G'), rejected=name==='B';
        const motion=(spec.kind==='motion' && (name==='C'||name==='D'))
          ||(spec.kind==='generated'&&name==='C')?16:0;
        const current=image(name,spec.views);
        write(t.source,rejected||generated?fill(()=>NaN):current);
        for(const key of ['post','output','history'])write(t[key],fill(()=>NaN));
        write(t.focus,fill(c=>c===1?1:c===2?motion:0));
        write(t.tile,fill(c=>c===0||c===3?motion:c===2?1:0,W/16,1),W/16,1);
        write(t.alt,fill(()=>0,W/16,1),W/16,1);
        const encoder=device.createCommandEncoder({label:spec.name+'-'+name});activeEncoder=encoder;activePose=false;
        // Match RHI ordering: the metadata copy is encoded before host UBO writes.
        admission.begin(encoder,{postUniformBuffer:ubos[0]});
        if(generated)admission.reduceBuffer(encoder,empty);
        else {
          const bones=identity();if(rejected)bones[0]=Math.fround(3e38);
          const publication=owner.encode(encoder,{source,pose:{boneMatrices:bones,bindMatrixInverse:identity(),
            matrixWorld:identity(),vertexCount:1},previousPositions:new Float32Array([7,8,9])});
          activePose=true;
          admission.reduceBuffer(encoder,readCharacterSkinPose(publication,{device,encoder}).status);
        }
        for(let view=0;view<spec.views;view++) {
          const params=new Float32Array(52);params.set([W,H],0);params[4]=2;params[5]=generated?1:0;
          params[6]=generated?4:0;params[8]=.25;params[9]=name==='A'?1:0;params[12]=1;params[14]=70;
          params[15]=1;params[19]=70;params[22]=1;params[24]=1;params[29]=1;
          params.set([view*W/spec.views,0,(view+1)*W/spec.views,H],48);
          device.queue.writeBuffer(ubos[view],0,params);
          if(!(spec.omitPrepare&&name==='C'))admission.preparePost(encoder,ubos[view]);
          const resources=[t.source.createView(),t.post.createView(),{buffer:ubos[view]},t.previous.createView(),
            t.accumulated.createView(),t.focus.createView(),t.tile.createView(),t.alt.createView()];
          const group=device.createBindGroup({layout,entries:resources.map((resource,binding)=>({binding,resource}))});
          const pass=encoder.beginComputePass({label:'actual post view '+view});
          pass.setPipeline(pipelines[spec.oldPost?'old':'current']);pass.setBindGroup(0,group);
          pass.dispatchWorkgroups(W/8,1);pass.end();
        }
        admission.compose(encoder,{candidate:t.post.createView(),previous:t.previous.createView(),
          accumulated:t.accumulated.createView(),output:t.output.createView(),history:t.history.createView()},W,H);
        const token=admission.captureResult(encoder);tokens.push({admission,token});
        encoder.copyTextureToTexture({texture:t.output},{texture:t.previous},[W,H]);
        encoder.copyTextureToTexture({texture:t.history},{texture:t.accumulated},[W,H]);
        encoder.copyBufferToBuffer(poison,0,staging,0,readBytes);
        for(const [index,key]of ['output','history'].entries())encoder.copyTextureToBuffer({texture:t[key]},
          {buffer:staging,offset:index*imageBytes,bytesPerRow:W*8},[W,H]);
        for(let view=0;view<spec.views;view++)encoder.copyBufferToBuffer(ubos[view],0,staging,imageBytes*2+view*208,208);
        device.queue.submit([encoder.finish()]);
        if(activePose)owner.afterSubmit(encoder);
        activeEncoder=null;activePose=false;
        await bounded(device.queue.onSubmittedWorkDone(),'frame fence');
        await pop(); check(!report.validationErrors.length&&!report.uncapturedErrors.length&&!report.deviceLosses.length,'GPU errors');
        const result=await bounded(admission.readResult(token),'admission result');
        await bounded(staging.mapAsync(GPUMapMode.READ),'map');
        let data;
        try {data=staging.getMappedRange().slice(0);}finally{staging.unmap();}
        const output=Float32Array.from(new Uint16Array(data,0,W*H*4),half);
        const history=Float32Array.from(new Uint16Array(data,imageBytes,W*H*4),half);
        check(output.every(Number.isFinite)&&history.every(Number.isFinite),'Unwritten/nonfinite image');
        check(output.every((v,i)=>v===history[i]),'Post and accepted history mismatch');
        check(result.rejected===(rejected?1:0),'Actual pose rejection status mismatch');
        const params=ubos.map((_,view)=>Array.from(new Float32Array(data,imageBytes*2+view*208,52).slice(8,10)));
        const negative=spec.omitPrepare||(spec.oldPost&&!spec.reference)||spec.oldCompose;
        const frame={name,rejected:result.rejected,postAlphaReset:params,rgbDifferencesFromCurrent:difference(output,current)};
        row.frames.push(frame);
        if(name==='A'||name==='B')check(difference(output,image('A',spec.views))===0,'Seed/rejection did not retain A');
        if(!negative) {
          if(name==='C') {
            check(params.every(p=>p[0]===1&&p[1]===1),'Recovery cut missing in a view');
            check(difference(output,current)===0,'Recovery used stale history/motion');
          }
          if(generated) {
            check(params.every(p=>p[0]===1&&p[1]===1),'Generated frame cleared recovery latch');
            check(difference(output,image('A',spec.views))===0,'Generated recovery shifted retained A');
          }
          if(name==='D') {
            check(params.every(p=>p[0]===.25&&p[1]===0),'Recovery latch failed to clear after real C');
            if(spec.kind==='history') {
              const c=image('C',spec.views),expected=Float32Array.from(current,(v,i)=>i%4===3?1:c[i]*.75+v*.25);
              check(difference(output,expected)===0,'Normal accumulation did not resume');
            } else if(spec.kind==='motion') {
              check(difference(output,current)>0,'Normal motion blur did not resume');
              const bits=new Uint16Array(data,0,W*H*4).slice();
              if(!spec.reference)motionOutputs.set(spec.views,bits);
              else {
                const original=motionOutputs.get(spec.views);
                check(original?.length===bits.length&&bits.every((word,i)=>word===original[i]),
                  'Resumed motion differs from original complete post output');
                report.motionReferences.push({views:spec.views,words:bits.length,exact:true,
                  currentSha256:await shaBytes(original),referenceSha256:await shaBytes(bits)});
              }
            }
          }
        } else if((spec.omitPrepare&&name==='C')||(spec.oldPost&&generated)
          ||(spec.oldCompose&&(name==='G2'||name==='C'))) {
          const expected=generated?image('A',spec.views):current;
          if(difference(output,expected)>0)row.contrastFrames.push(name);
        }
        await bounded(admission.retireResult(token),'result retirement');tokens.splice(tokens.findIndex(t=>t.token===token),1);
        device.pushErrorScope('validation');scope=true;emit();
      }
      const expectedContrast=spec.omitPrepare?['C']:spec.oldCompose?['G2','C']:
        spec.oldPost&&!spec.reference?['G1','G2']:[];
      check(JSON.stringify(row.contrastFrames)===JSON.stringify(expectedContrast),'Negative control inventory mismatch');
      row.ok=true;await bounded(admission.dispose(),'admission retirement');emit();
    }
  } catch(error) {report.errors.push(String(error.stack??error));}
  finally {
    retiring=true;
    try {
      if(activeEncoder&&activePose)owner?.abort(activeEncoder);
      if(device) {
        await pop();
        if(stagingMapped())for(const b of buffers)if(b.mapState==='mapped'||b.mapState==='pending')b.unmap();
        for(const {admission,token}of tokens)await bounded(admission.retireResult(token),'pending result retirement');
        for(const admission of admissions)await bounded(admission.dispose(),'owner retirement');
        await bounded(owner?.dispose(),'pose retirement');
        await bounded(device.queue.onSubmittedWorkDone(),'retirement fence');
        for(const b of buffers)b.destroy();for(const t of textures)t.destroy();
        device.destroy();report.retired=true;
      }
    } catch(error) {report.errors.push('Retirement: '+String(error));}
    finally {
      device?.destroy();
      for(const b of buffers) {if(b.mapState==='mapped'||b.mapState==='pending')b.unmap();b.destroy();}
      for(const t of textures)t.destroy();
    }
    report.ok=report.series.length===11&&report.series.every(s=>s.ok)&&report.motionReferences.length===2&&report.retired
      &&[report.errors,report.validationErrors,report.uncapturedErrors,report.deviceLosses].every(a=>!a.length);
    report.state='complete';emit();
  }
  function stagingMapped(){return buffers.some(b=>b.mapState==='mapped'||b.mapState==='pending');}
  return report;
}

if(typeof document!=='undefined') {
  const button=document.querySelector('#run'),output=document.querySelector('#report');
  button.addEventListener('click',()=>{
    button.disabled=true;
    runAdmissionHistoryRecovery(report=>{
      output.textContent=JSON.stringify(report,null,2);
      const download=document.querySelector('#download');
      if(download&&report.state==='complete') {
        download.href='data:application/json;charset=utf-8,'+encodeURIComponent(output.textContent);
        download.hidden=false;
      }
    })
      .catch(error=>{output.textContent=JSON.stringify({state:'complete',ok:false,errors:[String(error.stack??error)]});});
  },{once:true});
}
