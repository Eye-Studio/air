import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
function fixture(rigid){
  const begin=source.indexOf('    function finishPendingView()'),end=source.indexOf('\n    return {',begin);
  const draw=source.indexOf('      drawCharacter(drawState'),drawEnd=source.indexOf('      endFrame() {',draw);
  assert.ok(begin>=0&&end>begin&&draw>=0&&drawEnd>draw);
  const events=[],frame={rasterRigidPending:rigid,proCharacterOutput:{viewSlot:0,outputPassId:'outputDof',viewWidth:80,viewHeight:60}};
  const context={frame,encoder:{},proPipelines:{},proSceneBindGroups:[{}],proBufferBindGroups:{},
    ensureReflectionPasses:()=>Promise.resolve(),reportReflectionFailure(){},
    characterPass:{draw(){events.push('actor');}},
    targets:{state:{},copySceneForCharacter(){events.push('copy');},dispatchProRender(...args){events.push('finish');assert.equal(args[4].outputOnly,true);assert.equal(args[4].outputPassId,'outputDof');}}};
  vm.runInNewContext(`${source.slice(begin,end)};this.rhi=({${source.slice(draw,drawEnd)}finishView(){return finishPendingView();}});`,context);
  return {rhi:context.rhi,frame,events};
}
test('legacy actor view still finishes immediately exactly once',()=>{
  const f=fixture(false);f.rhi.drawCharacter({}, {}, {});
  assert.deepEqual(f.events,['copy','actor','finish']);assert.equal(f.frame.proCharacterOutput,null);
  assert.equal(f.rhi.finishView(),false);assert.equal(f.events.length,3);
});
test('rigid view defers optics after actor and permits exactly one explicit finish',()=>{
  const f=fixture(true);f.rhi.drawCharacter({}, {}, {});
  assert.deepEqual(f.events,['copy','actor']);assert.ok(f.frame.proCharacterOutput);
  assert.equal(f.rhi.finishView(),true);assert.equal(f.rhi.finishView(),false);
  assert.deepEqual(f.events,['copy','actor','finish']);
});
test('temporarily unavailable actor does not strand current view output',()=>{
  const f=fixture(true);f.rhi.drawCharacter(null,{},{});
  assert.deepEqual(f.events,[]);assert.equal(f.rhi.finishView(),true);
  assert.deepEqual(f.events,['finish']);
});
