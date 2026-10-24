import {createWaterTriangleNearestSource} from '../shaders/webgpu/water-triangle-nearest.mjs';
import {waterGeneratedSurfaceMeshSource} from '../shaders/webgpu/water-surface-vertex.mjs';
import {createWavefrontCollectSource,wavefrontInitSource} from '../shaders/webgpu/water-nearest-wavefront.mjs';
import {wavefrontCandidateSource,wavefrontResolveSource} from '../shaders/webgpu/water-nearest-wavefront-candidates.mjs';
import {nearestWavefrontRecords} from '../engine/water/nearest-wavefront-contract.mjs';
import {createWaterTriangleVisibilityPlan,refitWaterTriangleVisibility} from '../engine/water/triangle-visibility-plan.mjs';
import {compareWavefrontHits} from '../engine/water/nearest-wavefront-compare.mjs';

const button=document.querySelector('#run'),output=document.querySelector('#result');
const budgets=[[1,256,8],[2,256,8],[3,256,8],[4,256,8],[5,256,8],[256,1,8],
  [256,2,8],[256,16,8],[256,64,8],[256,95,8],[256,96,8],[256,2048,8],[256,2048,1]];
const seedSource=waterGeneratedSurfaceMeshSource+`
@group(0) @binding(4) var<storage,read> generatedIndices:array<u32>;
`+createWaterTriangleNearestSource()+nearestWavefrontRecords+`
@group(2) @binding(0) var<uniform> budgets:array<vec4u,${budgets.length}>;
@group(2) @binding(1) var<storage,read_write> contexts:array<WavefrontQuery>;
@group(2) @binding(2) var<storage,read_write> references:array<WavefrontHit>;
@compute @workgroup_size(32) fn seedBudgetCase(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&contexts)){return;}let budget=budgets[i];
  let hit=waterTriangleNearest(0u,vec3f(.25,.375,.375),vec3f(-.5,0.0,-.5),vec3f(0.0,1.0,0.0),
    true,f32(budget.z),budget.x,budget.y);
  references[i]=WavefrontHit(vec4u(11u,29u,i+1u,hit.state),hit);
  let origin=triangleIAffine(generatedVertices[0].position.xyz,generatedVertices[1].position.xyz,
    generatedVertices[2].position.xyz,vec2f(.375,.375));
  var q:WavefrontQuery;q.ids=vec4u(11u,29u,i+1u,1u);q.spec=vec4u(0u,1u,budget.xy);
  q.originLo=vec4f(origin.x.lo,origin.y.lo,origin.z.lo,0.0);
  q.originHi=vec4f(origin.x.hi,origin.y.hi,origin.z.hi,0.0);
  q.direction=vec4f(0.0,1.0,0.0,f32(budget.z));q.links=vec4u(0xffffffffu,0xffffffffu,0u,0u);
  contexts[i]=q;
}`;

button.onclick=async()=>{
  button.disabled=true;let device,scopeOpen=false;const owned=[],errors=[];
  const require=(yes,message)=>{if(!yes)throw Error(message);};
  try{
    const adapter=await navigator.gpu?.requestAdapter();require(adapter,'WebGPU adapter unavailable');
    device=await adapter.requestDevice();device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    device.pushErrorScope('validation');scopeOpen=true;
    async function compile(code,entryPoint){
      const module=device.createShaderModule({code});const info=await module.getCompilationInfo();
      require(!info.messages.some(x=>x.type==='error'),JSON.stringify(info.messages));
      return device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}});
    }
    const init=await compile(wavefrontInitSource,'wavefrontInitMain');
    const seed=await compile(seedSource,'seedBudgetCase');
    const collect=await compile(createWavefrontCollectSource(),'wavefrontCollectMain');
    const candidate=await compile(wavefrontCandidateSource,'wavefrontCandidateMain');
    const resolve=await compile(wavefrontResolveSource,'wavefrontResolveMain');
    const stop='if(q.ids.w==4u){wavefrontResolveUnknown(i,q.counts.x,q.counts.y);return;}';
    require(wavefrontResolveSource.split(stop).length===3,'Budget mutation seam');
    const mutant=await compile(wavefrontResolveSource.replaceAll(stop,''),'wavefrontResolveMain');
    function buffer(size,usage){const b=device.createBuffer({size,usage});owned.push(b);return b;}
    const count=budgets.length,capacity=count*96,plan=createWaterTriangleVisibilityPlan(96);
    const vertices=buffer(96*3*32,128|8),bases=buffer(96*3*8,128|8),index=buffer(96*3*4,128|8);
    const nodes=buffer(plan.nodeBytes,128|8),info=buffer(16,64|8),mesh=buffer(16,64|8),limits=buffer(16,64|8),expected=buffer(16,64|8);
    const cases=buffer(count*16,64|8),queries=buffer(count*112,128|4),references=buffer(count*96,128|4);
    const queue=buffer(32+capacity*24,128|4),candidates=buffer(capacity*96,128),hits=buffer(count*96,128|4),admissions=buffer(count*96,128);
    const queryOffset=count*192,queueOffset=queryOffset+count*112,read=buffer(queueOffset+32,1|8);
    device.queue.writeBuffer(info,0,Uint32Array.of(96,288,plan.leafCapacity,plan.nodeCount));
    device.queue.writeBuffer(mesh,0,Uint32Array.of(0,0,288,0));
    device.queue.writeBuffer(limits,0,Uint32Array.of(capacity,count,256,2048));
    device.queue.writeBuffer(expected,0,Uint32Array.of(11,29,77,91));
    device.queue.writeBuffer(index,0,Uint32Array.from({length:288},(_,i)=>i));
    device.queue.writeBuffer(cases,0,Uint32Array.from(budgets.flatMap(x=>[...x,0])));
    const group=(p,g,entries)=>device.createBindGroup({layout:p.getBindGroupLayout(g),entries:entries.map(([binding,b])=>({binding,resource:{buffer:b}}))});
    const seedGroups=[group(seed,0,[[0,vertices],[1,bases],[2,mesh],[4,index]]),
      group(seed,1,[[0,nodes],[1,vertices],[2,index],[3,info]]),group(seed,2,[[0,cases],[1,queries],[2,references]])];
    const initGroups=[group(init,0,[[0,queue],[1,expected],[2,limits]])];
    const collectGroups=[group(collect,0,[[0,nodes],[1,vertices],[2,index],[3,info],[4,queries],[5,queue],[6,expected],[7,limits]])];
    const candidateGroups=[group(candidate,0,[[0,vertices],[1,index],[2,queries],[3,queue],[4,candidates],[5,expected],[6,limits]])];
    const resolveGroups=p=>[group(p,0,[[0,queries],[1,queue],[2,candidates],[3,hits],[4,admissions],[5,expected],[6,limits]])];
    const normalGroups=resolveGroups(resolve),mutantGroups=resolveGroups(mutant);
    function pass(encoder,p,groups,n){const pass=encoder.beginComputePass();pass.setPipeline(p);groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(n);pass.end();}
    const results=[];let changedMutantWords=0,visitStops=0,triangleStops=0,complete=0;
    for(const mode of ['hit','tie','edge-unknown']){
      const v=new Float32Array(288*8),base=new Float32Array(288*2);
      for(let t=0;t<96;t++)for(let corner=0;corner<3;corner++){
        const target=t===64||(mode==='tie'&&t===65),offset=t===0||target?0:100;
        const edge=mode==='edge-unknown'&&t===64?1.5:0;
        const x=[-2,-2,2][corner]+offset+edge,z=[-2,2,-2][corner],at=t*3+corner;
        v.set([x,t===0?0:target?2:4,z,1,0,1,0,1],at*8);base.set([x,z],at*2);
      }
      const tree=refitWaterTriangleVisibility(plan,{vertices:v,indices:Uint32Array.from({length:288},(_,i)=>i)});
      device.queue.writeBuffer(vertices,0,v);device.queue.writeBuffer(bases,0,base);device.queue.writeBuffer(nodes,0,tree);
      async function run(p,groups){
        const encoder=device.createCommandEncoder();pass(encoder,init,initGroups,1);pass(encoder,seed,seedGroups,1);
        pass(encoder,collect,collectGroups,1);pass(encoder,candidate,candidateGroups,Math.ceil(capacity/64));pass(encoder,p,groups,1);
        encoder.copyBufferToBuffer(hits,0,read,0,count*96);encoder.copyBufferToBuffer(references,0,read,count*96,count*96);
        encoder.copyBufferToBuffer(queries,0,read,queryOffset,count*112);encoder.copyBufferToBuffer(queue,0,read,queueOffset,32);
        device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();await read.mapAsync(1);
        const words=new Uint32Array(read.getMappedRange().slice(0));read.unmap();return words;
      }
      const words=await run(resolve,normalGroups),comparison=compareWavefrontHits(words.subarray(0,count*24),words.subarray(count*24,count*48),{count,owner:11,serial:29});
      require(comparison.exact,`${mode}: ${JSON.stringify(comparison)}`);require(words[queueOffset/4+4]===0,`${mode}: unexpected fallback`);
      const states=[];
      for(let i=0;i<count;i++){
        const q=queryOffset/4+i*28,phase=words[q+3],reason=words[q+26];
        if(phase===4){if(reason===1)visitStops++;else if(reason===2)triangleStops++;else throw Error('Stop reason');}
        else if(phase===2)complete++;else throw Error(`Unexpected query phase ${phase}`);
        states.push({budget:budgets[i],phase,reason,state:words[i*24+3],visits:words[i*24+6],tested:words[i*24+7]});
      }
      const bad=await run(mutant,mutantGroups),negative=compareWavefrontHits(bad.subarray(0,count*24),bad.subarray(count*24,count*48),{count,owner:11,serial:29});
      changedMutantWords+=negative.changedWords;
      results.push({mode,comparison,states,mutantChangedWords:negative.changedWords});
    }
    require(visitStops>0&&triangleStops>0&&complete>0&&changedMutantWords>0,'Missing budget/control coverage');
    const validation=await device.popErrorScope();scopeOpen=false;require(!validation,validation?.message);require(!errors.length,errors.join('\n'));
    output.textContent=JSON.stringify({passed:true,cases:count*results.length,visitStops,triangleStops,complete,changedMutantWords,results,
      adapter:{vendor:adapter.info?.vendor,architecture:adapter.info?.architecture},errors,
      scope:'Actual collector/candidate/resolver vs canonical nearest on same mesh; exact GPU affine launch seeded without admission authentication; no fallback execution or game-quality claim'},null,2);
  }catch(error){output.textContent=JSON.stringify({passed:false,error:error.message,errors},null,2);}
  finally{if(device){if(scopeOpen)await device.popErrorScope().catch(()=>{});await device.queue.onSubmittedWorkDone().catch(()=>{});for(const b of owned)b.destroy();device.destroy();}button.disabled=false;}
};
