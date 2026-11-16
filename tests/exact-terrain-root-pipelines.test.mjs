import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {loadConformingDepthRootWitnessFixture} from '../tools/helpers/conforming-depth-root-witness.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createExactTerrainRootPipelines} from '../rhi/exact-terrain-root-pipelines.mjs';

const f=loadConformingDepthRootWitnessFixture(),h=await loadRayTransport('direct');
vm.runInNewContext(await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),{window:h.window});
const resourceContracts=h.window.EngineWebGPUProPipelines.getProResourceContracts();
function mock(error=false){
  const events=[],device={createShaderModule(d){events.push(['module',d]);return {getCompilationInfo:async()=>({messages:error?[{type:'error',message:'bad'}]:[]})};},
    createBindGroupLayout:d=>({descriptor:d}),createPipelineLayout:d=>({descriptor:d}),
    async createComputePipelineAsync(d){events.push(['pipeline',d]);return {descriptor:d};},
    createBindGroup(d){events.push(['group',d]);return {descriptor:d};}};
  const encoder={beginComputePass(d){events.push(['begin',d]);return {setPipeline:p=>events.push(['set',p]),
    setBindGroup:(i,g)=>events.push(['bind',i,g]),dispatchWorkgroups:(...a)=>events.push(['dispatch',a]),end:()=>events.push(['end'])};}};
  return {device,encoder,events};
}
const options=m=>({device:m.device,source:f.source,selector:h.window.EngineWgslModuleSelector,resourceContracts,
  sceneBindGroupLayout:{actual:'scene'},primaryBindGroupLayout:{actual:'primary'}});
test('three pipelines use actual source/contracts and warm groups reuse current frame scene bindings',async()=>{
  const m=mock(),sources=[],p=await createExactTerrainRootPipelines({...options(m),onSource:s=>sources.push(s)});
  assert.equal(m.events.filter(x=>x[0]==='pipeline').length,3);assert.equal(p.metadataBytes,144);
  assert.equal(sources.length,3);assert.ok(sources.every(s=>s.code.includes(s.entryPoint)));
  const input={encoder:m.encoder,sceneBindGroup:{scene:1},primaryBindGroup:{output:1},rootView:{root:1},metadataBuffer:{meta:1},viewport:{width:512,height:320}};
  p.encodeRead(input);const count=m.events.filter(x=>x[0]==='group').length;
  const nextScene={scene:2};p.encodeRead({...input,sceneBindGroup:nextScene});
  assert.equal(m.events.filter(x=>x[0]==='group').length,count);
  assert.equal(m.events.filter(x=>x[0]==='bind'&&x[1]===0).at(-1)[2],nextScene);
  assert.deepEqual(m.events.filter(x=>x[0]==='dispatch').at(-1)[1],[64,40,1]);
});
test('cold resources bind private writer buffers and use the explicit supplied dispatch only',async()=>{
  const m=mock(),p=await createExactTerrainRootPipelines(options(m));
  const target={encoder:m.encoder,uniformBuffer:{private:true},fieldBuffer:{field:true},targetView:{write:true},queueBuffer:{pending:true},ledgerBuffer:{ledger:true},paramsBuffer:{params:true},dispatch:[64,40,1]};
  p.encodeSeed(target);p.encodeAdvance({...target,dispatch:[2,1,1]});
  assert.deepEqual(m.events.filter(x=>x[0]==='dispatch').map(x=>x[1]),[[64,40,1],[2,1,1]]);
  const groups=m.events.filter(x=>x[0]==='group').map(x=>x[1]);
  assert.ok(groups.some(d=>d.entries.some(e=>e.binding===0&&e.resource.buffer===target.uniformBuffer)));
  assert.ok(groups.some(d=>d.entries.some(e=>e.resource===target.targetView)));
  assert.throws(()=>p.encodeSeed({...target,fieldBuffer:null}));
});
test('compiler errors refuse construction before any pipeline or dispatch',async()=>{
  const m=mock(true);await assert.rejects(createExactTerrainRootPipelines(options(m)),/shader compilation/);
  assert.equal(m.events.filter(x=>x[0]==='pipeline').length,0);
});
