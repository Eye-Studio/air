import test from 'node:test';
import assert from 'node:assert/strict';
import {createAtmosphereTiledGather} from '../rhi/atmosphere-tiled-gather.mjs';
const usage={STORAGE:1,COPY_DST:2,COPY_SRC:4,MAP_READ:8};
function fixture(){
  const buffers=[],events=[];
  const device={limits:{maxStorageBufferBindingSize:134217728,maxBufferSize:268435456},
    createBuffer(descriptor){const b={...descriptor,destroy(){events.push(['destroy',b]);}};buffers.push(b);return b;},
    queue:{writeBuffer(...args){events.push(['write',...args]);}}};
  const owner=createAtmosphereTiledGather({device,width:19,height:3,capacity:24,maxRequestsPerPixel:3,usage});
  const encoder={copyBufferToBuffer(...args){events.push(['copy',...args]);},beginComputePass(){events.push(['begin']);
    return {setPipeline(){},setBindGroup(){},dispatchWorkgroups(...args){events.push(['dispatch',...args]);},end(){events.push(['end']);}};}};
  return {owner,encoder,events,buffers};
}
test('each bounded tile resets via encoded copy, ends before readback, reuses exactly one request buffer',()=>{
  const {owner,encoder,events,buffers}=fixture();owner.arm(7);owner.encode({encoder});
  assert.equal(buffers.length,4);assert.equal(events.filter(e=>e[0]==='dispatch').length,owner.plan.count);
  let i=1;
  for(let tile=0;tile<owner.plan.count;tile++){
    assert.equal(events[i++][0],'copy');assert.equal(events[i++][0],'begin');
    assert.equal(events[i++][0],'dispatch');assert.equal(events[i++][0],'end');
    assert.equal(events[i++][0],'copy');if(tile===0)assert.equal(events[i++][0],'copy');
  }
  owner.submitted();assert.throws(()=>owner.arm(8));assert.throws(()=>owner.dispose(),/fenced/);
  owner.complete();owner.arm(8);assert.equal(owner.status().epoch,8);
});
test('generation and lifecycle reject stale/repeated operations and dispose each allocation once',()=>{
  const {owner,encoder,events}=fixture();assert.throws(()=>owner.encode({encoder}),/armed/);
  owner.arm(1);owner.encode({encoder});owner.submitted();owner.complete();
  assert.throws(()=>owner.arm(1),/Increasing/);owner.dispose();owner.dispose();
  assert.equal(events.filter(e=>e[0]==='destroy').length,4);
});
