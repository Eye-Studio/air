import {WATER_FRAME_ADMISSION_WGSL} from '../engine/water/frame-admission.mjs';
import {FRAME_BUFFER_ADMISSION_WGSL} from '../engine/render/frame-buffer-admission-source.mjs';

export async function createWaterFrameAdmissionPass(device, {diagnostics=false,bufferStatus=false}={}) {
  if(typeof diagnostics!=='boolean')throw TypeError('water frame admission diagnostics flag');
  if(typeof bufferStatus!=='boolean')throw TypeError('frame buffer admission flag');
  const compute=4;
  const preparePostLayout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:compute,buffer:{type:'read-only-storage',minBindingSize:8}},
    {binding:1,visibility:compute,buffer:{type:'storage',minBindingSize:208}},
  ]});
  const reduceLayout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:compute,texture:{sampleType:'uint'}},
    {binding:1,visibility:compute,buffer:{type:'storage',minBindingSize:4}},
    {binding:2,visibility:compute,buffer:{type:'uniform',minBindingSize:16}},
  ]});
  const diagnosticLayout=diagnostics?device.createBindGroupLayout({entries:[
    {binding:0,visibility:compute,texture:{sampleType:'uint'}},
    {binding:1,visibility:compute,buffer:{type:'storage',minBindingSize:32}},
    {binding:2,visibility:compute,buffer:{type:'uniform',minBindingSize:16}},
  ]}):null;
  const composeLayout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:compute,buffer:{type:'storage',minBindingSize:16}},
    ...[1,2,3].map(binding=>({binding,visibility:compute,texture:{sampleType:'unfilterable-float'}})),
    ...[4,5].map(binding=>({binding,visibility:compute,
      storageTexture:{access:'write-only',format:'rgba16float',viewDimension:'2d'}})),
  ]});
  const bufferLayout=bufferStatus?device.createBindGroupLayout({entries:[
    {binding:0,visibility:compute,buffer:{type:'read-only-storage',minBindingSize:4}},
    {binding:1,visibility:compute,buffer:{type:'storage',minBindingSize:4}},
  ]}):null;
  async function pipeline(name,layout) {
    const module=device.createShaderModule({label:`water-frame-${name}`,
      code:name==='bufferReduce'?FRAME_BUFFER_ADMISSION_WGSL:WATER_FRAME_ADMISSION_WGSL[name]});
    const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
    if(errors.length)throw Error(errors.map(m=>m.message).join('; '));
    return device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
      compute:{module,entryPoint:`${name}Main`}});
  }
  const reducePipeline=await pipeline('reduce',reduceLayout);
  const composePipeline=await pipeline('compose',composeLayout);
  const preparePostPipeline=await pipeline('preparePost',preparePostLayout);
  const diagnosticPipeline=diagnostics?await pipeline('diagnose',diagnosticLayout):null;
  const bufferPipeline=bufferStatus?await pipeline('bufferReduce',bufferLayout):null;
  const flag=device.createBuffer({label:'water-frame-rejection',size:16,usage:128|8|4});
  let census=null;
  try {if(diagnostics)census=device.createBuffer({label:'water-frame-status-census',size:32,usage:128|8|4});}
  catch(error){flag.destroy();throw error;}
  const frames=new WeakMap(),results=new WeakMap(),retained=new Set();
  let closing=false,disposal=null,lost=false;
  if(device.lost)Promise.resolve(device.lost).then(()=>{lost=true;},()=>{});
  function current(encoder) {
    if(closing)throw Error('water frame admission closing');
    const frame=frames.get(encoder);
    if(!frame||frame.composed)throw Error('water frame admission lifecycle');
    return frame;
  }
  function begin(encoder,{postUniformBuffer=null}={}) {
    if(closing||frames.has(encoder))throw Error('water frame admission lifecycle');
    if(postUniformBuffer!==null&&(postUniformBuffer.size!==208
      ||(postUniformBuffer.usage&4)!==4||postUniformBuffer===flag))
      throw RangeError('frame admission requires copyable post uniforms');
    // Commands snapshot the real/generated field after all host UBO writes and
    // before post can alter alpha/reset. No CPU readback or shared queue write.
    if(postUniformBuffer)encoder.copyBufferToBuffer(postUniformBuffer,20,flag,8,4);
    else encoder.clearBuffer(flag,8,4);
    encoder.clearBuffer(flag,0,4);frames.set(encoder,{count:0,pixels:0,composed:false});
    if(census)encoder.clearBuffer(census,0,32);
  }
  function reduce(encoder,status,parameters,width,height) {
    const frame=current(encoder);
    if(!status||!parameters?.buffer||parameters.size!==16||parameters.offset!==0
      ||!Number.isSafeInteger(parameters.buffer.size)||parameters.buffer.size<16||![width,height].every(n=>Number.isSafeInteger(n)&&n>0
        &&Math.ceil(n/8)<=(device.limits?.maxComputeWorkgroupsPerDimension??65535))) {
      throw RangeError('water frame admission reduction');
    }
    const pixels=frame.pixels+width*height;
    if(census&&(!Number.isSafeInteger(pixels)||pixels>0xffffffff))
      throw RangeError('water frame admission census counter capacity');
    const group=device.createBindGroup({layout:reduceLayout,entries:[{binding:0,resource:status},
      {binding:1,resource:{buffer:flag}},{binding:2,resource:parameters}]});
    const pass=encoder.beginComputePass({label:'water-frame-admission-reduce'});
    try{pass.setPipeline(reducePipeline);pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8),1);}
    finally{pass.end();}
    // Read the owning view's status before any later frame can reuse it.
    if(census) {
      const diagnosticGroup=device.createBindGroup({layout:diagnosticLayout,entries:[
        {binding:0,resource:status},{binding:1,resource:{buffer:census}},{binding:2,resource:parameters},
      ]});
      const diagnosticPass=encoder.beginComputePass({label:'water-frame-admission-diagnose'});
      try{diagnosticPass.setPipeline(diagnosticPipeline);diagnosticPass.setBindGroup(0,diagnosticGroup);
        diagnosticPass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8),1);}
      finally{diagnosticPass.end();}
    }
    frame.count++;frame.pixels=pixels;
  }
  function compose(encoder,views,width,height) {
    const frame=current(encoder);
    if(!frame.count||![width,height].every(n=>Number.isSafeInteger(n)&&n>0
      &&Math.ceil(n/8)<=(device.limits?.maxComputeWorkgroupsPerDimension??65535))) {
      throw RangeError('water frame admission composition');
    }
    const resources=[{buffer:flag},views.candidate,views.previous,views.accumulated,views.output,views.history];
    if(resources.some(value=>!value))throw TypeError('water frame admission views');
    const group=device.createBindGroup({layout:composeLayout,
      entries:resources.map((resource,binding)=>({binding,resource}))});
    const pass=encoder.beginComputePass({label:'water-frame-admission-compose'});
    try{pass.setPipeline(composePipeline);pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8),1);}
    finally{pass.end();}
    frame.composed=true;
  }
  function reduceBuffer(encoder,statusBuffer) {
    const frame=current(encoder);
    if(!bufferPipeline||!statusBuffer||!Number.isSafeInteger(statusBuffer.size)||statusBuffer.size<4
      ||statusBuffer.size%4!==0||(statusBuffer.usage&128)!==128||statusBuffer===flag) {
      throw RangeError('frame scalar status buffer required');
    }
    const group=device.createBindGroup({layout:bufferLayout,entries:[
      {binding:0,resource:{buffer:statusBuffer,offset:0,size:4}},
      {binding:1,resource:{buffer:flag,offset:0,size:4}},
    ]});
    const pass=encoder.beginComputePass({label:'frame-buffer-admission-reduce'});
    try{pass.setPipeline(bufferPipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(1,1,1);}
    finally{pass.end();}
    frame.count++;
  }
  function preparePost(encoder,buffer) {
    const frame=current(encoder);
    if(!frame.count||buffer?.size!==208)throw RangeError('water frame admission post ABI');
    const group=device.createBindGroup({layout:preparePostLayout,entries:[
      {binding:0,resource:{buffer:flag}},{binding:1,resource:{buffer}},
    ]});
    const pass=encoder.beginComputePass({label:'water-frame-admission-prepare-post'});
    try{pass.setPipeline(preparePostPipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(1,1,1);}
    finally{pass.end();}
  }
  function captureResult(encoder) {
    const frame=frames.get(encoder);
    if(closing||!frame?.composed||frame.captured)throw Error('water frame admission capture lifecycle');
    const size=census?36:4;
    const buffer=device.createBuffer({label:'water-frame-admission-result',size,usage:1|8});
    const token=Object.freeze(Object.create(null));
    const result={buffer,size,pixels:frame.pixels,readStarted:false,read:null,mapped:false,retirement:null,retired:false};
    results.set(token,result);retained.add(result);frame.captured=true;
    // Retain even if encoding throws: only fenced retirement may free staging.
    encoder.copyBufferToBuffer(flag,0,buffer,0,4);
    if(census)encoder.copyBufferToBuffer(census,0,buffer,4,32);
    return token;
  }
  function requireResult(token) {
    const result=results.get(token);
    if(!result)throw TypeError('water frame admission foreign result');
    return result;
  }
  async function readResult(token) {
    const result=requireResult(token);
    if(closing||result.readStarted||result.retirement||result.retired) {
      throw Error('water frame admission read lifecycle');
    }
    result.readStarted=true;
    // Caller must first await successful validation and the original submission fence.
    result.read=Promise.resolve().then(async()=>{
      await result.buffer.mapAsync(1,0,result.size);result.mapped=true;
      try {
        const range=result.buffer.getMappedRange(0,result.size);
        if(range.byteLength!==result.size)throw Error('water frame admission result size');
        const word=new Uint32Array(range)[0];
        if(word!==0&&word!==1)throw Error('water frame admission invalid result');
        const statusCounts=census?Object.freeze(Array.from(new Uint32Array(range).subarray(1))):null;
        if(statusCounts&&statusCounts.reduce((sum,count)=>sum+count,0)!==result.pixels)
          throw Error('water frame admission census pixel count mismatch');
        return Object.freeze(statusCounts?{rejected:word,statusCounts}:{rejected:word});
      } finally {
        result.buffer.unmap();result.mapped=false;
      }
    });
    return result.read;
  }
  async function retireResult(token) {
    return retire(requireResult(token));
  }
  function retire(result) {
    if(result.retired)return Promise.resolve();
    if(!result.retirement) {
      const attempt=Promise.resolve().then(async()=>{
        if(result.read)await result.read.catch(()=>{});
        if(!lost)await device.queue.onSubmittedWorkDone();
        if(result.mapped){result.buffer.unmap();result.mapped=false;}
        result.buffer.destroy();result.retired=true;retained.delete(result);
      });
      result.retirement=attempt;
      attempt.catch(()=>{if(result.retirement===attempt)result.retirement=null;});
    }
    return result.retirement;
  }
  function dispose() {
    closing=true;
    if(!disposal){const attempt=Promise.resolve().then(async()=>{
      const outcomes=await Promise.allSettled(Array.from(retained,retire));
      const failures=outcomes.filter(outcome=>outcome.status==='rejected').map(outcome=>outcome.reason);
      if(failures.length)throw new AggregateError(failures,'water frame admission result retirement failed');
      if(!lost)await device.queue.onSubmittedWorkDone();
      flag.destroy();
      if(census)census.destroy();
    });disposal=attempt;
      attempt.catch(()=>{if(disposal===attempt)disposal=null;});}
    return disposal;
  }
  return Object.freeze({begin,reduce,reduceBuffer,preparePost,compose,captureResult,readResult,retireResult,dispose});
}
