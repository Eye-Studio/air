import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

export function intervalCoreCases(){
  const cases=[],add=(op,values,invalid=false)=>cases.push({op,values:values.map(Math.fround),invalid});
  for(const value of [0,-0,2**-149,-(2**-149),2**-126,-(2**-126),1,-1,Infinity,NaN])add(0,[value],!Number.isFinite(value));
  for(const values of [[1,2,3,4],[-4,-2,1,3],[-1,1,-1,1],[2**-126,2**-126,.5,.5]])
    for(const op of [1,2,3,4])add(op,values,op===4&&values[2]<=0&&values[3]>=0);
  add(1,[2,-1,0,1],true);add(3,[3.4028234663852886e38,3.4028234663852886e38,2,2],true);
  add(4,[1,1,0,1],true);add(4,[1,1,2**127,2**127],true);
  for(const value of [2**-126,1,2,12345,2**126,0,-1])add(5,[value,value],value<=0);
  for(const values of [[1e8,1,-1e8,1,1,1],[8192,-8192,2**-13,1,1,1],[0,0,0,1,2,3]])add(6,values);
  let seed=17816;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let i=0;i<128;i++){
    const a=[Math.fround((random()-.5)*1e4),Math.fround((random()-.5)*1e4)].sort((a,b)=>a-b);
    const b=[Math.fround(1+random()*100),Math.fround(1+random()*100)].sort((a,b)=>a-b);
    for(const op of [1,2,3,4])add(op,[...a,...b]);
    add(6,Array.from({length:6},()=>Math.fround((random()-.5)*1e4)));
  }
  return cases;
}

export const intervalCoreProbeWgsl=f32IntervalCoreWgsl+`
@group(0) @binding(0) var<storage,read> inputs:array<u32>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=arrayLength(&outputs)){return;}
  let at=id.x*16u;
  let a=vec2f(bitcast<f32>(inputs[at+1u]),bitcast<f32>(inputs[at+2u]));
  let b=vec2f(bitcast<f32>(inputs[at+3u]),bitcast<f32>(inputs[at+4u]));
  var bound=airIvInvalid();var actual=0.0;
  switch inputs[at]{
    case 0u:{bound=airIvPoint(a.x);actual=a.x;}
    case 1u:{bound=airIvAdd(a,b);actual=a.x+b.x;}
    case 2u:{bound=airIvSub(a,b);actual=a.x-b.x;}
    case 3u:{bound=airIvMul(a,b);actual=a.x*b.x;}
    case 4u:{bound=airIvDiv(a,b);actual=a.x/b.x;}
    case 5u:{bound=airIvSqrt(a);actual=sqrt(a.x);}
    case 6u:{
      let c=vec2f(bitcast<f32>(inputs[at+5u]),bitcast<f32>(inputs[at+6u]));
      bound=airIvDot3(airIvPoint(a.x),airIvPoint(a.y),airIvPoint(b.x),airIvPoint(b.y),airIvPoint(c.x),airIvPoint(c.y));
      actual=dot(vec3f(a.x,a.y,b.x),vec3f(b.y,c.x,c.y));
    }
    default:{}
  }
  outputs[id.x]=vec4f(bound,actual,select(0.0,1.0,airIvValid(bound)));
}`;

export function checkIntervalCoreOutput(cases,bytes){
  assert.equal(bytes.byteLength,cases.length*16);
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let valid=0,invalid=0;
  cases.forEach(({op,values:v,invalid:bad},i)=>{
    const lo=data.getFloat32(i*16,true),hi=data.getFloat32(i*16+4,true),actual=data.getFloat32(i*16+8,true),flag=data.getFloat32(i*16+12,true);
    assert.equal(flag,bad?0:1,'validity case '+i);
    if(bad){invalid++;assert.ok(lo>hi);return;}
    valid++;assert.ok(Number.isFinite(lo)&&Number.isFinite(hi)&&lo<=hi);
    const inside=x=>assert.ok(lo<=x&&x<=hi,'case '+i+' value '+x+' outside '+lo+','+hi);
    inside(actual);
    if(op===0){inside(v[0]);if(Math.abs(v[0])<2**-126)inside(0);}
    if(op>=1&&op<=4)for(const a of v.slice(0,2))for(const b of v.slice(2,4))
      inside(Math.fround(op===1?a+b:op===2?a-b:op===3?a*b:a/b));
    if(op===5)for(const a of v.slice(0,2))inside(Math.fround(Math.sqrt(a)));
    if(op===6){
      const F=Math.fround,p=[F(v[0]*v[3]),F(v[1]*v[4]),F(v[2]*v[5])];
      for(const [a,b,c]of [[0,1,2],[0,2,1],[1,2,0]])inside(F(F(p[a]+p[b])+p[c]));
    }
  });
  return {cases:cases.length,valid,invalid,scope:'Finite arithmetic corpus only; no whole-field, compiler-universal, visibility or FPS certificate.'};
}

async function run(dawn,out){
  await mkdir(out);const cases=intervalCoreCases(),words=new Uint32Array(cases.length*16),floats=new Float32Array(words.buffer);
  cases.forEach(({op,values},i)=>{words[i*16]=op;floats.set(values,i*16+1);});
  const save=(name,value)=>writeFile(join(out,name),value,{flag:'wx'});
  await save('probe.wgsl',intervalCoreProbeWgsl);await save('inputs.bin',Buffer.from(words.buffer));
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const errors=[];let result;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter();assert.ok(adapter);const device=await adapter.requestDevice();
    device.addEventListener('uncapturederror',event=>errors.push(event.error.message));device.pushErrorScope('validation');
    const owned=[];let mapped=false;
    const own=resource=>(owned.push(resource),resource);
    const input=own(device.createBuffer({size:words.byteLength,usage:136}));
    const output=own(device.createBuffer({size:cases.length*16,usage:132}));
    const readback=own(device.createBuffer({size:output.size,usage:9}));
    try{
      device.queue.writeBuffer(input,0,words);
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module:device.createShaderModule({code:intervalCoreProbeWgsl}),entryPoint:'main'}});
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:output}}]});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(Math.ceil(cases.length/64));pass.end();encoder.copyBufferToBuffer(output,0,readback,0,output.size);
      device.queue.submit([encoder.finish()]);await readback.mapAsync(1);mapped=true;
      const raw=Buffer.from(readback.getMappedRange().slice(0));await save('outputs.bin',raw);
      result=checkIntervalCoreOutput(cases,raw);
    }finally{
      if(mapped)readback.unmap();await device.queue.onSubmittedWorkDone();
      const validation=await device.popErrorScope();if(validation)errors.push(validation.message);
      for(const resource of owned.reverse())resource.destroy();device.destroy();
    }
  });
  await save('report.json',JSON.stringify({...result,errors},null,2));assert.deepEqual(errors,[]);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const[dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
  if(child==='child')await run(resolve(dawn),resolve(out));
  else{
    await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],
      {deadlineMs:90000,onOutput:(name,bytes)=>logs[name].push(bytes)});
    for(const [name,parts]of Object.entries(logs))await writeFile(join(resolve(out),name+'.log'),Buffer.concat(parts));
    await writeFile(join(resolve(out),'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));
    if(!owner.passed)process.exitCode=1;
  }
}
