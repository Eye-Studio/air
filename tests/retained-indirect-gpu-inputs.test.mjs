import test from 'node:test';
import assert from 'node:assert/strict';
import {buildIndirectPrimaryFrameFixture} from '../tools/helpers/indirect-primary-frame-fixture.mjs';
import {createRetainedIndirectGpuInputs} from '../tools/helpers/retained-indirect-gpu-inputs.mjs';

const f=await buildIndirectPrimaryFrameFixture({width:512,height:320});
test.before(()=>{globalThis.GPUBufferUsage={UNIFORM:64,COPY_DST:8};});
test.after(()=>{delete globalThis.GPUBufferUsage;});
function input(){
  let allocations=0;
  return{args:{device:{createBuffer(){allocations++;throw Error('coherence passed');}},program:f.program,frame:f.frame.slice(),
    primaryFrame:f.frame.slice(),sourceScene:f.scene,own:x=>x,save:async()=>{}},count:()=>allocations};
}
test('retained geometry, full frame and source contracts agree before any GPU allocation',async()=>{
  const m=input();await assert.rejects(createRetainedIndirectGpuInputs(m.args),/coherence passed/);assert.equal(m.count(),1);
  const sun=input();sun.args.frame[40]=.25;sun.args.frame[41]=.75;
  await assert.rejects(createRetainedIndirectGpuInputs(sun.args),/coherence passed/);assert.equal(sun.count(),1);
});
test('camera, current geometry, F64 origin, shader or contracts drift rejects before allocation',async()=>{
  const mutations=[a=>a.primaryFrame[4]+=1,a=>a.frame[4]+=1,
    a=>a.sourceScene={...a.sourceScene,metadata:{...a.sourceScene.metadata,origin:[1,2,3]}},
    a=>{const terrain=a.sourceScene.terrain.slice();terrain[8]+=1;a.sourceScene={...a.sourceScene,terrain};},
    a=>a.program={...a.program,trace:a.program.trace+'\n// drift'},
    a=>a.program={...a.program,contracts:{}},a=>a.copies=3];
  for(const mutate of mutations){const m=input();mutate(m.args);await assert.rejects(createRetainedIndirectGpuInputs(m.args));assert.equal(m.count(),0);}
});
