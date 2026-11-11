import test from 'node:test';
import assert from 'node:assert/strict';
import {compilationTimeline} from '../tools/helpers/compilation-timeline.mjs';

test('QA compilation timeline preserves real objects, labels, stages and async intervals',async()=>{
  const events=[],sent=[],pipeline={},module={getCompilationInfo:async()=>({messages:[]})};let clock=0;
  const raw={createShaderModule(d){sent.push(d);return module;},
    async createComputePipelineAsync(d){sent.push(d);assert.equal(d.compute.module,module);return pipeline;},
    destroy(){assert.equal(this,raw);}};
  const device=compilationTimeline(raw,{record:e=>events.push(e),now:()=>++clock});
  assert.equal(device.createShaderModule({label:'tile',code:'source'}),module);
  await module.getCompilationInfo();
  const descriptor={layout:{},compute:{module,entryPoint:'tileNeighborMaxMain',constants:{TEST:1}}};
  assert.equal(await device.createComputePipelineAsync(descriptor),pipeline);assert.equal(sent[1],descriptor);
  descriptor.compute.constants.TEST=2;
  assert.equal(events.length,6);assert.equal(events[4].stages[0].module.label,'tile');
  assert.equal(events[4].stages[0].entryPoint,'tileNeighborMaxMain');assert.equal(events[4].stages[0].constants.TEST,1);
  for(let i=0;i<6;i+=2){assert.equal(events[i].id,events[i+1].id);assert.ok(events[i+1].endMs>events[i].startMs);}
  assert.equal(device.createRenderPipelineAsync,undefined);device.destroy();
});
test('timeline retains rejection and synchronous throw without manufacturing readiness',async()=>{
  const events=[],error=Error('driver failed');
  const device=compilationTimeline({createComputePipelineAsync:async()=>{throw error;},createRenderPipeline(){throw error;}},
    {record:e=>events.push(e)});
  await assert.rejects(device.createComputePipelineAsync({}),e=>e===error);
  assert.throws(()=>device.createRenderPipeline({}),e=>e===error);
  assert.equal(events[1].status,'rejected');assert.equal(events[3].status,'rejected');
  assert.match(events[1].error,/driver failed/);
});
