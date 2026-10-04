import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as cap from '../engine/water/mass-cap-drop.mjs';

const source=readFileSync(new URL('./liquid-mass-cap-browser.mjs',import.meta.url),'utf8').replace(/^import[^\n]*\n/,'');
async function run(stopAt){
  const output={textContent:''};let watchdog,inputData,modules=0;
  const device={lost:new Promise(()=>{}),destroy(){},addEventListener(){},pushErrorScope(){},
    async popErrorScope(){if(stopAt==='scope')watchdog();return null;},
    createShaderModule(){modules++;return {async getCompilationInfo(){return {messages:[]};}};},
    async createComputePipelineAsync(){return {getBindGroupLayout(){return {};}};},
    createBindGroup(){return {};},
    createBuffer({size}){const data=new ArrayBuffer(size);return {size,data,destroy(){},async mapAsync(){},getMappedRange(){return data;},unmap(){}};},
    createCommandEncoder(){return {
      beginComputePass(){return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(){},end(){}};},
      copyBufferToBuffer(_source,_a,target){
        const values=new Float32Array(target.data);
        for(let i=0;i<inputData.length/8;i++){
          try{
            const drop=cap.createMassCapDrop({volumeM3:inputData[i*8+4],center:Array.from(inputData.slice(i*8,i*8+3)),floorY:inputData[i*8+3]});
            const radius=Math.fround(drop.radiusM),achieved=Math.fround(cap.massCapVolume(radius,drop.height));
            values.set([radius,achieved,Math.abs(achieved/drop.targetVolumeM3-1),1,
              Math.min(radius,Math.fround(drop.height)),0,0,0],i*8);
          }catch{}
        }
      },finish(){return {};}};},
    queue:{writeBuffer(_buffer,_offset,data){inputData=data.slice();},submit(){}},
  };
  await vm.runInNewContext(`(async()=>{${source}\n})()`,{
    ...cap,document:{getElementById:()=>output},navigator:{gpu:{async requestAdapter(){return {info:{vendor:'mock',architecture:'mock'},async requestDevice(){return device;}};}}},
    fetch:async()=>({ok:true,text:async()=>''}),TextEncoder,Float32Array,Uint8Array,
    crypto:{subtle:{async digest(){if(stopAt==='digest')watchdog();return new ArrayBuffer(32);}}},
    setTimeout(callback){watchdog=callback;return 1;},clearTimeout(){},
    GPUBufferUsage:{STORAGE:128,COPY_DST:8,COPY_SRC:4,MAP_READ:1},GPUMapMode:{READ:1},
  });
  return {report:JSON.parse(output.textContent),modules};
}

test('actual mass-cap witness cannot overwrite watchdog failure after scope settlement',async()=>{
  const {report}=await run('scope');
  assert.equal(report.phase,'failed');assert.match(report.failure,/exceeded 30 seconds/);
});
test('actual mass-cap witness cannot allocate shaders after digest timeout',async()=>{
  const {report,modules}=await run('digest');
  assert.equal(report.phase,'failed');assert.match(report.failure,/exceeded 30 seconds/);assert.equal(modules,0);
});
test('actual mass-cap witness mock success remains distinguishable from real GPU evidence',async()=>{
  const {report}=await run(null);assert.equal(report.phase,'passed');assert.equal(report.cases,93);
});
